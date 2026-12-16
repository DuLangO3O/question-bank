// js/store.js — 轻量发布订阅，用于跨视图刷新数据
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(event, payload) { for (const fn of listeners) fn(event, payload); }

// 导入完成后需要题库页重置视图状态（排序/筛选/分页），保证按识别顺序展示。
// 用一次性标志跨视图传递，返回后由题库页消费并清除。
let bankResetRequested = false;
export function requestBankReset() { bankResetRequested = true; }
export function consumeBankReset() {
  const v = bankResetRequested;
  bankResetRequested = false;
  return v;
}

// 科目 / 章节的共享缓存（减少各视图重复读取）
let subjectCache = [];
let chapterCache = [];
export function setSubjectCache(list) { subjectCache = list; }
export function getSubjectCache() { return subjectCache; }
export function subjectName(id) {
  const s = subjectCache.find(x => x.id === id);
  return s ? s.name : '未分类';
}
export function setChapterCache(list) { chapterCache = list; }
export function getChapterCache() { return chapterCache; }
export function chapterName(id) {
  const c = chapterCache.find(x => x.id === id);
  return c ? c.name : '';
}
