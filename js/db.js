// js/db.js —— IndexedDB 数据层（Promise 封装）
const DB_NAME = 'question-bank-app-v2';
const DB_VERSION = 2;
const STORES = ['subjects', 'chapters', 'questions', 'wrongAnswers', 'examRecords'];

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

// ---- 打开数据库 ----
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('subjects')) db.createObjectStore('subjects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chapters')) {
        const ch = db.createObjectStore('chapters', { keyPath: 'id' });
        ch.createIndex('subjectId', 'subjectId', { unique: false });
      }
      if (!db.objectStoreNames.contains('questions')) {
        const q = db.createObjectStore('questions', { keyPath: 'id' });
        q.createIndex('subjectId', 'subjectId', { unique: false });
        q.createIndex('type', 'type', { unique: false });
      }
      if (!db.objectStoreNames.contains('wrongAnswers')) db.createObjectStore('wrongAnswers', { keyPath: 'questionId' });
      if (!db.objectStoreNames.contains('examRecords')) db.createObjectStore('examRecords', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('数据库升级被其它标签页阻塞，请关闭本项目的其它标签页后刷新'));
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(name, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const store = tx.objectStore(name);
    let result;
    Promise.resolve(fn(store, tx)).then((r) => { result = r; }).catch(reject);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getAll(name) {
  return withStore(name, 'readonly', (store) => reqToPromise(store.getAll()));
}
async function getCount(name) {
  return withStore(name, 'readonly', (store) => reqToPromise(store.count()));
}
async function clearStore(name) {
  return withStore(name, 'readwrite', (store) => reqToPromise(store.clear()));
}

// ---- subjects ----
const subjects = {
  async list() { return (await getAll('subjects')).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)); },
  async get(id) {
    return withStore('subjects', 'readonly', (s) => reqToPromise(s.get(id)));
  },
  async add(data) {
    const rec = { id: data.id || uid(), name: data.name, createdAt: Date.now() };
    await withStore('subjects', 'readwrite', (s) => reqToPromise(s.add(rec)));
    return rec;
  },
  async update(id, patch) {
    const cur = await this.get(id);
    if (!cur) return null;
    const rec = { ...cur, ...patch, id };
    await withStore('subjects', 'readwrite', (s) => reqToPromise(s.put(rec)));
    return rec;
  },
  async remove(id) {
    await withStore('subjects', 'readwrite', (s) => reqToPromise(s.delete(id)));
    // 同步移除该科目下的章节，并清空题目的章节归属
    const chs = await chapters.listBySubject(id);
    for (const ch of chs) await chapters.remove(ch.id);
  },
  async count() { return getCount('subjects'); },
  async clear() { return clearStore('subjects'); },
};

// ---- chapters ----
const chapters = {
  async list() { return (await getAll('chapters')).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)); },
  async listBySubject(subjectId) {
    return (await this.list()).filter(c => c.subjectId === subjectId);
  },
  async get(id) { return withStore('chapters', 'readonly', (s) => reqToPromise(s.get(id))); },
  async add(data) {
    const rec = { id: data.id || uid(), subjectId: data.subjectId || '', name: data.name, createdAt: Date.now() };
    await withStore('chapters', 'readwrite', (s) => reqToPromise(s.add(rec)));
    return rec;
  },
  async update(id, patch) {
    const cur = await this.get(id);
    if (!cur) return null;
    const rec = { ...cur, ...patch, id };
    await withStore('chapters', 'readwrite', (s) => reqToPromise(s.put(rec)));
    return rec;
  },
  async remove(id) {
    await withStore('chapters', 'readwrite', (s) => reqToPromise(s.delete(id)));
    // 清空该题集下题目的章节归属（题目本身保留）
    const all = await getAll('questions');
    const affected = all.filter(q => q.chapterId === id);
    if (affected.length) {
      await withStore('questions', 'readwrite', (s) => {
        for (const q of affected) s.put({ ...q, chapterId: '', updatedAt: Date.now() });
      });
    }
  },
  async count() { return getCount('chapters'); },
  async clear() { return clearStore('chapters'); },
};

// ---- questions ----
// 固定题型顺序：单选 → 多选 → 判断 → 填空 → 简答
const TYPE_ORDER = ['single', 'multiple', 'judge', 'fill', 'short'];

// 自定义顺序：有 manualOrder 的按数值升序，没有的按创建时间排在后面
function sortByManual(list) {
  return list.slice().sort((a, b) => {
    const ao = Number.isFinite(a.manualOrder) ? a.manualOrder : 1e9 + (a.createdAt || 0);
    const bo = Number.isFinite(b.manualOrder) ? b.manualOrder : 1e9 + (b.createdAt || 0);
    return ao - bo;
  });
}

// 判重纯函数放在独立模块，便于单测；此处重新导出保持对外 API 不变
import { normalizeStem, duplicateKey } from './dedupe.js?v=20';
export { normalizeStem, duplicateKey };

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function matchFilters(q, { subjectId, chapterId, chapterIds, type }) {
  if (subjectId && q.subjectId !== subjectId) return false;
  // 多章节筛选：数组非空时取并集；兼容旧的单个 chapterId
  const ids = Array.isArray(chapterIds) && chapterIds.length ? chapterIds : (chapterId ? [chapterId] : []);
  if (ids.length && !ids.includes(q.chapterId)) return false;
  if (type && (!Array.isArray(type) ? q.type !== type : !type.includes(q.type))) return false;
  return true;
}
function matchSearch(q, kw) {
  if (!kw) return true;
  const k = kw.toLowerCase();
  const hay = [q.stem, q.analysis, q.answer, ...(q.options || []).map(o => o.text)].join(' ').toLowerCase();
  return hay.includes(k);
}

const questions = {
  async list() { return sortByManual(await getAll('questions')); },
  async get(id) { return withStore('questions', 'readonly', (s) => reqToPromise(s.get(id))); },
  async add(data) {
    const rec = { ...data, id: data.id || uid(), createdAt: data.createdAt || Date.now(), updatedAt: Date.now() };
    await withStore('questions', 'readwrite', (s) => reqToPromise(s.add(rec)));
    return rec;
  },
  async update(id, patch) {
    const cur = await this.get(id);
    if (!cur) return null;
    const rec = { ...cur, ...patch, id, updatedAt: Date.now() };
    await withStore('questions', 'readwrite', (s) => reqToPromise(s.put(rec)));
    return rec;
  },
  async remove(id) {
    await withStore('questions', 'readwrite', (s) => reqToPromise(s.delete(id)));
    // 同步移除错题记录
    await withStore('wrongAnswers', 'readwrite', (s) => reqToPromise(s.delete(id)));
  },
  async bulkAdd(list) {
    const now = Date.now();
    // 按传入顺序（即识别顺序）写入递增的 manualOrder，接在题库现有题目之后。
    // createdAt 也逐题递增，使“录入时间”排序同样保持识别顺序。
    const all = await getAll('questions');
    const effectiveOrder = q => Number.isFinite(q.manualOrder)
      ? q.manualOrder
      : 1e9 + (q.createdAt || 0);
    let next = all.reduce((m, q) => Math.max(m, effectiveOrder(q)), -1) + 1;
    const recs = list.map((q, i) => ({
      ...q,
      id: q.id || uid(),
      createdAt: q.createdAt || (now + i),
      manualOrder: Number.isFinite(q.manualOrder) ? q.manualOrder : next++,
      updatedAt: now,
    }));
    await withStore('questions', 'readwrite', (s) => {
      for (const r of recs) s.put(r);
    });
    return recs;
  },
  // 重复检测：题干 + 选项都完全一致才算重复；excludeId 用于编辑时排除自身
  // question 可传整题对象；也兼容仅传题干字符串（此时按旧规则只比题干，但调用方应传整题）
  async findDuplicate(question, excludeId = '') {
    const isObj = question && typeof question === 'object';
    const stemKey = normalizeStem(isObj ? question.stem : question);
    if (!stemKey) return null;
    const key = isObj ? duplicateKey(question) : stemKey;
    const all = await getAll('questions');
    return all.find(q => q.id !== excludeId && duplicateKey(q) === key) || null;
  },
  // 批量去重：过滤掉与题库已有题重复、以及本次列表内部重复的题目（题干+选项都相同）
  async filterDuplicates(list) {
    const all = await getAll('questions');
    const seen = new Set(all.filter(q => normalizeStem(q.stem)).map(q => duplicateKey(q)));
    const accepted = [], duplicates = [];
    for (const q of list) {
      const stemKey = normalizeStem(q.stem);
      const key = duplicateKey(q);
      if (stemKey && seen.has(key)) { duplicates.push(q); continue; }
      if (stemKey) seen.add(key);
      accepted.push(q);
    }
    return { accepted, duplicates };
  },
  // 全库查重：按「题干+选项」指纹分组，返回每组含 2 题以上的重复题组。
  // 跳过空题干题（无意义）；组内题目保持题库顺序，第一题视为保留项。
  async findDuplicateGroups() {
    const all = await getAll('questions');
    const buckets = new Map();
    for (const q of all) {
      if (!normalizeStem(q.stem)) continue; // 空题干不参与查重
      const key = duplicateKey(q);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(q);
    }
    const groups = [];
    for (const items of buckets.values()) {
      if (items.length >= 2) groups.push(items);
    }
    groups.sort((a, b) => (b.length - a.length) || String(a[0].stem || '').localeCompare(String(b[0].stem || ''), 'zh-CN'));
    return groups;
  },
  async query({ subjectId, chapterId, chapterIds, type } = {}) {
    const all = await getAll('questions');
    return sortByManual(all.filter(q => matchFilters(q, { subjectId, chapterId, chapterIds, type })));
  },
  async search(keyword, { subjectId, chapterId, chapterIds, type } = {}) {
    const all = await getAll('questions');
    return all.filter(q => matchFilters(q, { subjectId, chapterId, chapterIds, type }) && matchSearch(q, keyword));
  },
  async random({ subjectId, chapterId, chapterIds, type, types, count = 10 } = {}) {
    const filter = { subjectId, chapterId, chapterIds, type: types || type };
    const all = await getAll('questions');
    const pool = all.filter(q => matchFilters(q, filter));
    return shuffle(pool).slice(0, count);
  },
  // 按题型配额抽题：每类随机抽 n 道，按固定题型顺序（单选→多选→判断→填空→简答）拼接
  // quotas: { single: 3, multiple: 2, ... }，0/不填表示不出该题型
  async randomByQuota({ subjectId, chapterId, chapterIds, quotas = {} } = {}) {
    const all = await getAll('questions');
    const pool = all.filter(q => matchFilters(q, { subjectId, chapterId, chapterIds }));
    const byType = {};
    for (const q of pool) (byType[q.type] || (byType[q.type] = [])).push(q);
    const questions = [];
    const shortages = [];
    for (const t of TYPE_ORDER) {
      const want = Math.max(0, parseInt(quotas[t], 10) || 0);
      if (want === 0) continue;
      const bucket = shuffle(byType[t] || []);
      const got = Math.min(want, bucket.length);
      if (got < want) shortages.push({ type: t, want, got });
      questions.push(...bucket.slice(0, got));
    }
    return { questions, shortages, totalWant: TYPE_ORDER.reduce((n, t) => n + Math.max(0, parseInt(quotas[t], 10) || 0), 0) };
  },
  // 持久化自定义顺序：按给定 id 顺序写入连续的 manualOrder
  async reorder(orderedIds) {
    const all = await getAll('questions');
    const map = new Map(all.map(q => [q.id, q]));
    const now = Date.now();
    await withStore('questions', 'readwrite', (s) => {
      orderedIds.forEach((id, i) => {
        const q = map.get(id);
        if (q) s.put({ ...q, manualOrder: i, updatedAt: now });
      });
    });
    return orderedIds.length;
  },
  // 按题型分组排序（组内保持原顺序），用于练习的「先单选后多选」等顺序
  groupByType(list) {
    const buckets = {};
    for (const q of list) (buckets[q.type] || (buckets[q.type] = [])).push(q);
    const out = [];
    for (const t of TYPE_ORDER) if (buckets[t]) out.push(...buckets[t]);
    // 兜底：未知题型追加在后
    for (const t of Object.keys(buckets)) if (!TYPE_ORDER.includes(t)) out.push(...buckets[t]);
    return out;
  },
  async count() { return getCount('questions'); },
  async clear() { return clearStore('questions'); },
};

// ---- wrongAnswers ----
const wrongAnswers = {
  async list() {
    const all = await getAll('wrongAnswers');
    return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  },
  async has(questionId) {
    const r = await withStore('wrongAnswers', 'readonly', (s) => reqToPromise(s.get(questionId)));
    return !!r;
  },
  async add({ questionId, subjectId }) {
    await withStore('wrongAnswers', 'readwrite', (s) => reqToPromise(s.put({ questionId, subjectId, createdAt: Date.now() })));
  },
  async remove(questionId) {
    await withStore('wrongAnswers', 'readwrite', (s) => reqToPromise(s.delete(questionId)));
  },
  async count() { return getCount('wrongAnswers'); },
  async clear() { return clearStore('wrongAnswers'); },
};

// ---- examRecords ----
const examRecords = {
  async list() {
    const all = await getAll('examRecords');
    return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  },
  async add(data) {
    const rec = { ...data, id: data.id || uid(), createdAt: data.createdAt || Date.now() };
    await withStore('examRecords', 'readwrite', (s) => reqToPromise(s.add(rec)));
    return rec;
  },
  async remove(id) {
    await withStore('examRecords', 'readwrite', (s) => reqToPromise(s.delete(id)));
  },
  async count() { return getCount('examRecords'); },
  async clear() { return clearStore('examRecords'); },
};

// ---- 导出 / 导入 ----
async function exportAll() {
  const [subjectsList, chaptersList, questionsList, wrongList, examList] = await Promise.all([
    getAll('subjects'), getAll('chapters'), getAll('questions'), getAll('wrongAnswers'), getAll('examRecords'),
  ]);
  return {
    app: 'question-bank-app',
    version: DB_VERSION,
    exportedAt: new Date().toISOString(),
    subjects: subjectsList,
    chapters: chaptersList,
    questions: questionsList,
    wrongAnswers: wrongList,
    examRecords: examList,
  };
}

async function importAll(data, { mode = 'merge' } = {}) {
  if (!data || typeof data !== 'object') throw new Error('导入数据格式无效');
  if (mode === 'replace') {
    await Promise.all(STORES.map(clearStore));
  }
  const now = Date.now();
  if (Array.isArray(data.subjects)) {
    await withStore('subjects', 'readwrite', (s) => {
      for (const r of data.subjects) s.put({ ...r, id: r.id || uid() });
    });
  }
  if (Array.isArray(data.chapters)) {
    await withStore('chapters', 'readwrite', (s) => {
      for (const r of data.chapters) s.put({ ...r, id: r.id || uid() });
    });
  }
  if (Array.isArray(data.questions)) {
    await withStore('questions', 'readwrite', (s) => {
      for (const r of data.questions) s.put({ ...r, id: r.id || uid(), updatedAt: r.updatedAt || now });
    });
  }
  if (Array.isArray(data.wrongAnswers)) {
    await withStore('wrongAnswers', 'readwrite', (s) => {
      for (const r of data.wrongAnswers) s.put(r);
    });
  }
  if (Array.isArray(data.examRecords)) {
    await withStore('examRecords', 'readwrite', (s) => {
      for (const r of data.examRecords) s.put({ ...r, id: r.id || uid() });
    });
  }
  return {
    subjects: data.subjects?.length || 0,
    chapters: data.chapters?.length || 0,
    questions: data.questions?.length || 0,
    wrongAnswers: data.wrongAnswers?.length || 0,
    examRecords: data.examRecords?.length || 0,
  };
}

export const db = {
  ready: openDB(),
  subjects,
  chapters,
  questions,
  wrongAnswers,
  examRecords,
  exportAll,
  importAll,
};

// 暴露到 window，便于控制台调试与自动化测试（同一连接，清理不会触发 onblocked）
if (typeof window !== 'undefined') {
  window.db = db;
}

export default db;
