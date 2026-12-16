// js/ui.js — 通用 DOM 工具与交互反馈
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') node.innerHTML = v;
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(c) : c);
  }
  return node;
}

let toastTimer = null;
export function toast(msg, type = '') {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast show' + (type ? ' ' + type : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 2400);
}

// 绑定空格键快捷操作，返回解绑函数。
// 在输入框/文本域/下拉框中不拦截（保证填空、简答可以正常输入空格）；
// 弹出对话框时也不拦截；避免长按重复触发。
export function bindSpaceKey(handler) {
  const onKeyDown = (e) => {
    if (e.key !== ' ' && e.code !== 'Space') return;
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
    if (document.querySelector('.modal-mask.show')) return;
    e.preventDefault();
    handler(e);
  };
  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}

// 简易确认对话框（异步）
export function confirmDialog(message, { title = '确认', okText = '确定', danger = false } = {}) {
  return new Promise((resolve) => {
    const mask = el('div', { class: 'modal-mask show' });
    const modal = el('div', { class: 'modal' }, [
      el('h3', {}, title),
      el('div', { class: 'muted', style: 'margin-bottom:18px;line-height:1.7' }, message),
      el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px' }, [
        el('button', { class: 'btn', onClick: () => { mask.remove(); resolve(false); } }, '取消'),
        el('button', { class: danger ? 'btn btn-danger' : 'btn btn-primary', onClick: () => { mask.remove(); resolve(true); } }, okText),
      ]),
    ]);
    mask.appendChild(modal);
    mask.addEventListener('click', (e) => { if (e.target === mask) { mask.remove(); resolve(false); } });
    document.body.appendChild(mask);
  });
}

// 通用模态框：传入内容节点，返回 { close, el }
export function openModal(contentNode, { title = '', width = 560 } = {}) {
  const mask = el('div', { class: 'modal-mask show' });
  const modal = el('div', { class: 'modal', style: `max-width:${width}px` });
  if (title) modal.appendChild(el('h3', {}, title));
  modal.appendChild(contentNode);
  mask.appendChild(modal);
  mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
  document.body.appendChild(mask);
  function close() { mask.remove(); }
  return { close, el: modal };
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

export const QUESTION_TYPES = [
  { value: 'single', label: '单选题' },
  { value: 'multiple', label: '多选题' },
  { value: 'judge', label: '判断题' },
  { value: 'fill', label: '填空题' },
  { value: 'short', label: '简答题' },
];
export const TYPE_LABEL = Object.fromEntries(QUESTION_TYPES.map(t => [t.value, t.label]));

// 按总题量分摊到各题型：保持当前相对比例；当前全 0 时平均分配；余数按小数部分补齐
export function distributeQuotas(total, current, types, max = 200) {
  const n = Math.max(0, Math.min(1000, parseInt(total, 10) || 0));
  const vals = types.map(t => Math.max(0, parseInt(current?.[t], 10) || 0));
  const sum = vals.reduce((a, b) => a + b, 0);
  const raw = sum === 0 ? types.map(() => n / types.length) : vals.map(v => v / sum * n);
  const base = raw.map(Math.floor);
  let rem = n - base.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < rem; k++) base[order[k % order.length].i]++;
  const out = {};
  types.forEach((t, i) => { out[t] = Math.min(max, base[i]); });
  return out;
}

export function typeTag(type) {
  const map = { single: 'tag-blue', multiple: 'tag-blue', judge: 'tag', fill: 'tag-warn', short: 'tag-warn' };
  return el('span', { class: 'tag ' + (map[type] || 'tag') }, TYPE_LABEL[type] || type);
}

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsText(file, 'utf-8');
  });
}

// 章节多选组件：可同时勾选多个章节，抽题为所选章节并集
// chapters: [{id, name, subjectId}]，selectedIds: 字符串数组（原地维护），onChange: 选中变化时回调
export function chapterMultiSelect(chapters, selectedIds, onChange) {
  const root = el('div', { class: 'chapter-multi' });
  const countEl = el('span', { class: 'muted', style: 'font-size:12px' });
  const boxes = new Map();

  const syncCount = () => { countEl.textContent = selectedIds.length ? `已选 ${selectedIds.length} 章` : '未选 = 全部章节'; };

  if (!chapters.length) {
    root.appendChild(el('div', { class: 'muted', style: 'font-size:12px' }, '该科目下暂无章节（未选章节 = 全部题目）'));
    return root;
  }

  const bar = el('div', { class: 'row wrap', style: 'gap:8px;align-items:center;margin-bottom:6px' }, [
    el('button', { class: 'btn btn-sm btn-ghost', onClick: () => {
      chapters.forEach(c => { if (!selectedIds.includes(c.id)) selectedIds.push(c.id); });
      boxes.forEach((cb, id) => { cb.checked = true; });
      syncCount(); onChange && onChange();
    } }, '全选章节'),
    el('button', { class: 'btn btn-sm btn-ghost', onClick: () => {
      selectedIds.length = 0;
      boxes.forEach(cb => { cb.checked = false; });
      syncCount(); onChange && onChange();
    } }, '清空（全部章节）'),
    countEl,
  ]);
  root.appendChild(bar);

  const grid = el('div', { class: 'row wrap', style: 'gap:8px 14px' });
  for (const c of chapters) {
    const cb = el('input', { type: 'checkbox', checked: selectedIds.includes(c.id), onChange: (e) => {
      const i = selectedIds.indexOf(c.id);
      if (e.target.checked && i < 0) selectedIds.push(c.id);
      if (!e.target.checked && i >= 0) selectedIds.splice(i, 1);
      syncCount(); onChange && onChange();
    } });
    boxes.set(c.id, cb);
    grid.appendChild(el('label', { class: 'row', style: 'gap:5px;cursor:pointer;font-size:13px' }, [cb, el('span', {}, c.name)]));
  }
  root.appendChild(grid);
  syncCount();
  return root;
}
