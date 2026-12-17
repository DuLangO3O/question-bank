// js/views/bank.js —— 题库管理：列表/筛选/搜索/分页/增删改
import { el, toast, confirmDialog, QUESTION_TYPES, TYPE_LABEL, typeTag, downloadJSON, readFileAsText, openModal } from '../ui.js?v=20';
import { db } from '../db.js?v=20';
import { openQuestionEditor } from '../questionEditor.js?v=20';
import { getSubjectCache, getChapterCache, subjectName, chapterName, emit, setSubjectCache, setChapterCache, consumeBankReset } from '../store.js?v=20';

const PAGE_SIZE = 50;
// 科目筛选项的特殊值：无科目或所属科目已不存在的题目
const UNCATEGORIZED = '__uncategorized__';
const state = { keyword: '', subjectId: '', chapterId: '', type: '', sort: 'manual', page: 1, selected: new Set() };

// 排序方式：manual=拖拽自定义顺序；其余为临时视图排序（不改变存储顺序）
const SORT_OPTIONS = [
  ['manual', '自定义顺序（可拖拽）'],
  ['created-desc', '录入时间（新→旧）'],
  ['created-asc', '录入时间（旧→新）'],
  ['type', '题型'],
  ['subject', '科目'],
  ['stem', '题干'],
];
const TYPE_RANK = { single: 0, multiple: 1, judge: 2, fill: 3, short: 4 };

export const bankView = {
  async mount(container) {
    this.container = container;
    // 从导入页跳转过来时，重置视图状态，保证新导入题目按识别顺序（自定义顺序）展示
    if (consumeBankReset()) {
      state.sort = 'manual';
      state.page = 1;
      state.keyword = '';
      state.subjectId = '';
      state.chapterId = '';
      state.type = '';
      state.selected.clear();
    }
    this.subjects = getSubjectCache();
    this.chapters = getChapterCache();
    this.all = await db.questions.list();
    this.searchTimer = null;
    await this.render();
    return this;
  },

  getFiltered() {
    const kw = state.keyword.trim().toLowerCase();
    const validSubjectIds = new Set(this.subjects.map(s => s.id));
    const isUncategorized = state.subjectId === UNCATEGORIZED;
    const list = this.all.filter(q => {
      if (isUncategorized) {
        // 未分类：没有科目，或科目已被删除（指向不存在的科目）
        if (q.subjectId && validSubjectIds.has(q.subjectId)) return false;
      } else if (state.subjectId && q.subjectId !== state.subjectId) return false;
      // 未分类视图下忽略章节筛选
      if (!isUncategorized && state.chapterId && q.chapterId !== state.chapterId) return false;
      if (state.type && q.type !== state.type) return false;
      if (kw) {
        const hay = [q.stem, q.analysis, q.answer, ...(q.options || []).map(o => o.text)].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    // manual 模式下 this.all 已按 manualOrder 排好；其余为临时视图排序
    if (state.sort === 'created-desc') list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    else if (state.sort === 'created-asc') list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    else if (state.sort === 'type') list.sort((a, b) =>
      (TYPE_RANK[a.type] ?? 99) - (TYPE_RANK[b.type] ?? 99) || (a.createdAt || 0) - (b.createdAt || 0));
    else if (state.sort === 'subject') list.sort((a, b) =>
      String(subjectName(a.subjectId)).localeCompare(String(subjectName(b.subjectId)), 'zh-CN')
      || chapterName(a.chapterId).localeCompare(chapterName(b.chapterId), 'zh-CN'));
    else if (state.sort === 'stem') list.sort((a, b) => String(a.stem || '').localeCompare(String(b.stem || ''), 'zh-CN'));
    return list;
  },

  async render() {
    const c = this.container;
    c.innerHTML = '';
    this.subjects = getSubjectCache();
    this.chapters = getChapterCache();
    if (state.chapterId && !this.chapters.some(c => c.id === state.chapterId)) state.chapterId = '';
    const filtered = this.getFiltered();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;
    const start = (state.page - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    // 清理已不存在的选中项（删除/导入后），并同步全选状态
    const validIds = new Set(this.all.map(q => q.id));
    for (const id of state.selected) if (!validIds.has(id)) state.selected.delete(id);
    const pageAllSelected = pageItems.length > 0 && pageItems.every(q => state.selected.has(q.id));
    const selectedCount = state.selected.size;

    const toolbar = el('div', { class: 'toolbar' }, [
      el('input', {
        class: 'input', style: 'max-width:280px', placeholder: '搜索题干/选项/解析…', value: state.keyword,
        onInput: (e) => { state.keyword = e.target.value; state.page = 1; this.debounceRender(); },
      }),
      el('select', { class: 'select', style: 'max-width:160px', onChange: (e) => {
        state.subjectId = e.target.value; state.chapterId = ''; state.page = 1; this.render();
      } }, [
        el('option', { value: '', selected: !state.subjectId }, '全部科目'),
        el('option', { value: UNCATEGORIZED, selected: state.subjectId === UNCATEGORIZED },
          `未分类（${this.all.filter(q => !q.subjectId || !this.subjects.some(s => s.id === q.subjectId)).length}）`),
        ...this.subjects.map(s => el('option', { value: s.id, selected: state.subjectId === s.id }, s.name)),
      ]),
      el('select', { class: 'select', style: 'max-width:160px', disabled: state.subjectId === UNCATEGORIZED, onChange: (e) => { state.chapterId = e.target.value; state.page = 1; this.render(); } }, [
        el('option', { value: '', selected: !state.chapterId }, state.subjectId === UNCATEGORIZED ? '未分类（无章节）' : '全部章节'),
        ...this.chapters.filter(c => !state.subjectId || c.subjectId === state.subjectId).map(c =>
          el('option', { value: c.id, selected: state.chapterId === c.id }, c.name)),
      ]),
      el('select', { class: 'select', style: 'max-width:140px', onChange: (e) => { state.type = e.target.value; state.page = 1; this.render(); } }, [
        el('option', { value: '', selected: !state.type }, '全部题型'),
        ...QUESTION_TYPES.map(t => el('option', { value: t.value, selected: state.type === t.value }, t.label)),
      ]),
      el('select', { class: 'select', style: 'max-width:190px', title: '题库排序方式', onChange: (e) => {
        state.sort = e.target.value; state.page = 1; this.render();
      } }, SORT_OPTIONS.map(([v, label]) =>
        el('option', { value: v, selected: state.sort === v }, label))),
      el('div', { class: 'right' }, el('button', { class: 'btn btn-primary', onClick: () => this.editQuestion(null) }, '＋ 新增题目')),
    ]);

    const backupBar = el('div', { class: 'row', style: 'gap:8px;justify-content:flex-end;margin-bottom:10px' }, [
      el('button', { class: 'btn btn-sm', onClick: () => openDedupe(this) }, '🔍 查重'),
      el('button', { class: 'btn btn-sm', onClick: () => this.doExport() }, '⬇ 导出题库'),
      el('button', { class: 'btn btn-sm', onClick: () => this.triggerImport() }, '⬆ 导入题库'),
    ]);

    const head = el('div', { class: 'row wrap', style: 'margin-bottom:10px;gap:10px;align-items:center' }, [
      el('span', { class: 'muted' }, `共 ${total} 题${this.all.length !== total ? `（总 ${this.all.length}）` : ''}`),
      el('span', { class: 'select-divider' }, '|'),
      el('label', { class: 'row', style: 'gap:6px;cursor:pointer;user-select:none' }, [
        el('input', {
          type: 'checkbox', checked: pageAllSelected,
          onChange: (e) => this.toggleSelectPage(pageItems, e.target.checked),
        }),
        el('span', {}, '全选本页'),
      ]),
      el('span', { class: 'muted', style: 'font-size:12px' }, `已选 ${selectedCount} 题`),
      el('button', {
        class: 'btn btn-sm btn-danger', disabled: selectedCount === 0,
        onClick: () => this.bulkDelete(),
      }, `删除选中${selectedCount ? ` (${selectedCount})` : ''}`),
      selectedCount > 0 ? el('button', { class: 'btn btn-sm btn-ghost', onClick: () => { state.selected.clear(); this.render(); } }, '取消选择') : null,
    ]);

    const list = pageItems.length === 0
      ? el('div', { class: 'card pad' }, el('div', { class: 'empty' }, [
          el('div', { class: 'big' }, '📚'),
          el('div', {}, state.keyword || state.subjectId || state.type ? '没有符合条件的题目' : '题库为空，去「导入题库」添加题目吧'),
        ]))
      : el('div', { class: 'card' }, el('div', { class: 'list' }, pageItems.map(q => this.row(q))));

    const pager = total > PAGE_SIZE ? el('div', { class: 'row', style: 'justify-content:center;gap:8px;margin-top:14px' }, [
      el('button', { class: 'btn btn-sm', disabled: state.page <= 1, onClick: () => { state.page--; this.render(); } }, '上一页'),
      el('span', { class: 'muted' }, `第 ${state.page} / ${totalPages} 页`),
      el('button', { class: 'btn btn-sm', disabled: state.page >= totalPages, onClick: () => { state.page++; this.render(); } }, '下一页'),
    ]) : null;

    c.appendChild(el('div', {}, [
      el('h1', { class: 'page-title' }, '题库管理'),
      el('p', { class: 'page-sub' }, '浏览、搜索、编辑和管理题目'),
      toolbar, backupBar, head, list, pager,
    ]));
  },

  debounceRender() {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.render(), 200);
  },

  // ---------- 导出 / 导入备份 ----------
  async doExport() {
    const data = await db.exportAll();
    const name = `题库备份-${new Date().toISOString().slice(0, 10)}.json`;
    downloadJSON(name, data);
    toast(`已导出：科目 ${data.subjects.length} · 题目 ${data.questions.length}`, 'success');
  },

  triggerImport() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => { const f = input.files[0]; if (f) this.doImport(f); };
    input.click();
  },

  async doImport(file) {
    let data;
    try { data = JSON.parse(await readFileAsText(file)); }
    catch { toast('文件不是有效的 JSON', 'error'); return; }
    if (!data || !Array.isArray(data.questions)) { toast('文件格式不正确：缺少题目数据', 'error'); return; }
    const counts = {
      subjects: data.subjects?.length || 0,
      questions: data.questions.length,
      wrongAnswers: data.wrongAnswers?.length || 0,
      examRecords: data.examRecords?.length || 0,
    };
    const mode = { value: 'merge' };
    let m;
    const content = el('div', {}, [
      el('div', { class: 'muted', style: 'line-height:1.8' },
        `将导入：科目 ${counts.subjects} · 题目 ${counts.questions} · 错题 ${counts.wrongAnswers} · 模考记录 ${counts.examRecords}`),
      el('div', { class: 'field', style: 'margin-top:12px' }, [
        el('span', { class: 'lbl' }, '导入方式'),
        el('select', { class: 'select', onChange: (e) => { mode.value = e.target.value; } }, [
          el('option', { value: 'merge', selected: true }, '合并（保留现有，同 ID 覆盖）'),
          el('option', { value: 'replace' }, '覆盖（先清空当前题库）'),
        ]),
      ]),
      el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:16px' }, [
        el('button', { class: 'btn', onClick: () => m.close() }, '取消'),
        el('button', { class: 'btn btn-primary', onClick: () => this.confirmImport(data, mode.value, m) }, '确认导入'),
      ]),
    ]);
    m = openModal(content, { title: '导入题库', width: 460 });
  },

  async confirmImport(data, mode, m) {
    if (mode === 'replace') {
      const ok = await confirmDialog('覆盖导入会清空当前所有科目、题目、错题与模考记录，确定继续？', { title: '确认覆盖', okText: '清空并导入', danger: true });
      if (!ok) return;
    }
    const res = await db.importAll(data, { mode });
    m.close();
    const [subs, chs] = await Promise.all([db.subjects.list(), db.chapters.list()]);
    setSubjectCache(subs);
    setChapterCache(chs);
    this.subjects = subs;
    this.chapters = chs;
    this.all = await db.questions.list();
    emit('data-changed');
    toast(`导入完成：题目 ${res.questions} 题`, 'success');
    await this.render();
  },

  row(q) {
    const canDrag = state.sort === 'manual';
    const handle = canDrag ? el('span', {
      draggable: true,
      title: '按住拖动，调整题目顺序',
      style: 'cursor:grab;user-select:none;color:var(--muted);flex-shrink:0;font-size:18px;line-height:1.2;padding:0 2px',
      onDragStart: (e) => {
        this.dragId = q.id;
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', q.id); } catch (_) {}
        handle.style.opacity = '0.4';
      },
      onDragEnd: () => { this.dragId = ''; handle.style.opacity = '1'; },
    }, '⠿') : null;

    const row = el('div', {
      class: 'list-item' + (state.selected.has(q.id) ? ' selected' : ''),
      onDragOver: canDrag ? (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        row.style.background = 'var(--primary-soft)';
      } : null,
      onDragLeave: canDrag ? () => { row.style.background = ''; } : null,
      onDrop: canDrag ? (e) => {
        e.preventDefault();
        e.stopPropagation();
        row.style.background = '';
        const src = this.dragId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
        this.moveQuestion(src, q.id);
      } : null,
    }, [
      handle,
      el('input', {
        type: 'checkbox', style: 'margin-top:3px;flex-shrink:0;cursor:pointer;width:16px;height:16px',
        checked: state.selected.has(q.id),
        onChange: (e) => this.toggleSelect(q.id, e.target.checked),
      }),
      el('div', { style: 'flex:1;min-width:0' }, [
        el('div', { class: 'row', style: 'gap:8px;margin-bottom:3px;flex-wrap:wrap' }, [
          typeTag(q.type),
          el('span', { class: 'tag' }, subjectName(q.subjectId)),
          chapterName(q.chapterId) ? el('span', { class: 'tag tag-purple' }, chapterName(q.chapterId)) : null,
        ]),
        el('div', { style: 'font-weight:600;word-break:break-all' }, truncate(q.stem, 100)),
        el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px' }, `答案：${q.answer || '—'}`),
      ]),
      el('div', { class: 'row' }, [
        el('button', { class: 'btn btn-sm', onClick: () => this.editQuestion(q) }, '编辑'),
        el('button', { class: 'btn btn-sm btn-danger', onClick: () => this.deleteQuestion(q) }, '删除'),
      ]),
    ]);
    return row;
  },

  // 拖拽：把 dragId 移到 targetId 所在位置，按全局顺序重新编号并持久化
  async moveQuestion(dragId, targetId) {
    this.dragId = '';
    if (!dragId || !targetId || dragId === targetId) return;
    const ordered = this.all.map(q => q.id);
    const from = ordered.indexOf(dragId);
    const to = ordered.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ordered.splice(from, 1);
    ordered.splice(to, 0, dragId);
    await db.questions.reorder(ordered);
    this.all = await db.questions.list();
    emit('questions-changed');
    toast('顺序已保存');
    await this.render();
  },

  toggleSelect(id, checked) {
    if (checked) state.selected.add(id); else state.selected.delete(id);
    this.render();
  },

  toggleSelectPage(pageItems, checked) {
    for (const q of pageItems) {
      if (checked) state.selected.add(q.id); else state.selected.delete(q.id);
    }
    this.render();
  },

  async bulkDelete() {
    const ids = [...state.selected];
    if (ids.length === 0) { toast('请先选择要删除的题目', 'error'); return; }
    const ok = await confirmDialog(
      `确认删除选中的 ${ids.length} 道题吗？关联错题记录会一并移除，此操作不可撤销。`,
      { title: '批量删除', okText: `删除 ${ids.length} 题`, danger: true }
    );
    if (!ok) return;
    let removed = 0;
    for (const id of ids) {
      try { await db.questions.remove(id); removed++; } catch (e) { /* 单题失败不中断其余 */ }
    }
    state.selected.clear();
    emit('questions-changed');
    toast(`已删除 ${removed} 题${removed < ids.length ? `，${ids.length - removed} 题删除失败` : ''}`, 'success');
    this.all = await db.questions.list();
    await this.render();
  },

  editQuestion(q) {
    openQuestionEditor(q ? { ...q } : null, {
      subjects: this.subjects,
      chapters: this.chapters || [],
      title: q ? '编辑题目' : '新增题目',
      checkDuplicate: (question) => db.questions.findDuplicate(question, q ? q.id : ''),
      onSave: async (saved) => {
        if (q) { await db.questions.update(q.id, saved); toast('已更新'); }
        else { await db.questions.add(saved); toast('已添加'); }
        this.all = await db.questions.list();
        emit('questions-changed');
        await this.render();
      },
    });
  },

  async deleteQuestion(q) {
    const ok = await confirmDialog(`确认删除这道题吗？\n\n${truncate(q.stem, 60)}`, { title: '删除题目', okText: '删除', danger: true });
    if (!ok) return;
    await db.questions.remove(q.id);
    emit('questions-changed');
    toast('已删除');
    this.all = await db.questions.list();
    await this.render();
  },
};

// 全库查重弹窗：题干+选项完全一致的题目归为一组，支持逐组查看与一键去重
async function openDedupe(view) {
  const groups = await db.questions.findDuplicateGroups();
  let m;

  if (groups.length === 0) {
    const empty = el('div', { class: 'empty', style: 'padding:20px 0' }, [
      el('div', { class: 'big' }, '✅'),
      el('div', {}, '未发现重复题目'),
      el('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, `已扫描 ${view.all.length} 题，题干与选项均不重复`),
    ]);
    m = openModal(el('div', {}, [empty,
      el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:14px' },
        el('button', { class: 'btn btn-primary', onClick: () => m.close() }, '知道了')),
    ]), { title: '查重结果', width: 480 });
    return;
  }

  // 每组：保留第一题，其余标记为待删除
  const toRemove = new Set();
  const summary = el('div', { class: 'muted' });
  function updateBar() {
    const totalItems = groups.reduce((n, g) => n + g.length, 0);
    summary.textContent = `发现 ${groups.length} 组重复，共 ${totalItems} 题；将删除 ${toRemove.size} 题`;
  }
  const groupNodes = groups.map((items, gi) => {
    const rows = items.map((q, qi) => el('div', {
      class: 'row', style: 'gap:8px;align-items:flex-start;padding:8px 10px;border:1px solid var(--border,#e3e3e3);border-radius:8px;margin-bottom:6px',
    }, [
      el('input', {
        type: 'checkbox',
        checked: qi > 0,
        disabled: qi === 0,
        onChange: (e) => { if (e.target.checked) toRemove.add(q.id); else toRemove.delete(q.id); updateBar(); },
      }),
      el('div', { style: 'flex:1;min-width:0' }, [
        el('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-bottom:3px' }, [
          typeTag(q.type),
          el('span', { class: 'tag' }, subjectName(q.subjectId)),
          qi === 0 ? el('span', { class: 'tag tag-purple' }, '保留') : el('span', { class: 'tag tag-warn' }, '重复'),
        ]),
        el('div', { style: 'word-break:break-all' }, truncate(q.stem, 120)),
      ]),
    ]));
    // 初始化待删除集合：每组除第一题外全部
    for (let i = 1; i < items.length; i++) toRemove.add(items[i].id);
    return el('div', { class: 'card', style: 'padding:10px;margin-bottom:10px' }, [
      el('div', { class: 'muted', style: 'font-size:12px;margin-bottom:6px' }, `第 ${gi + 1} 组 · ${items.length} 题相同`),
      ...rows,
    ]);
  });

  const removeBtn = el('button', { class: 'btn btn-sm btn-danger' }, '删除选中重复题');
  updateBar();

  removeBtn.addEventListener('click', async () => {
    if (toRemove.size === 0) { toast('没有选中要删除的题目', 'error'); return; }
    const ok = await confirmDialog(
      `确认删除选中的 ${toRemove.size} 道重复题吗？每组保留的第一题不受影响，关联错题会一并移除，此操作不可撤销。`,
      { title: '去重确认', okText: `删除 ${toRemove.size} 题`, danger: true }
    );
    if (!ok) return;
    let removed = 0;
    for (const id of toRemove) {
      try { await db.questions.remove(id); removed++; } catch (_) {}
    }
    m.close();
    emit('questions-changed');
    toast(`已删除 ${removed} 道重复题`, 'success');
    view.all = await db.questions.list();
    await view.render();
  });

  const content = el('div', {}, [
    el('div', { class: 'muted', style: 'line-height:1.7;margin-bottom:10px' },
      '按「题干 + 选项」完全一致判定重复（忽略标点、空格、大小写）。每组默认保留第一题，可勾选要删除的重复项。'),
    el('div', { style: 'max-height:55vh;overflow:auto' }, groupNodes),
    el('div', { class: 'row', style: 'justify-content:space-between;align-items:center;margin-top:12px;gap:8px' }, [
      summary,
      el('div', { class: 'row', style: 'gap:8px' }, [
        el('button', { class: 'btn', onClick: () => m.close() }, '关闭'),
        removeBtn,
      ]),
    ]),
  ]);
  m = openModal(content, { title: '题库查重', width: 720 });
};

function truncate(s, n) { const t = String(s || ''); return t.length > n ? t.slice(0, n) + '…' : t; }
