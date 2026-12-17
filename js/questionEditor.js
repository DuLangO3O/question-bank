// js/questionEditor.js —— 可复用的题目编辑模态框（导入预览 / 题库管理共用）
import { el, toast, openModal, QUESTION_TYPES } from './ui.js?v=20';

function nextKey(options) {
  const used = new Set((options || []).map(o => o.key));
  for (let i = 0; i < 26; i++) {
    const k = String.fromCharCode(65 + i);
    if (!used.has(k)) return k;
  }
  return 'Z';
}

export function openQuestionEditor(question, { subjects = [], chapters = [], defaultSubjectId = '', onSave, title = '编辑题目', checkDuplicate } = {}) {
  const q = JSON.parse(JSON.stringify(question || {}));
  // 兜底默认值
  q.type = q.type || 'single';
  q.stem = q.stem || '';
  q.analysis = q.analysis || '';
  q.answer = q.answer || '';
  q.options = Array.isArray(q.options) ? q.options : [];
  q.subjectId = q.subjectId || defaultSubjectId || '';
  q.chapterId = q.chapterId || '';
  if ((q.type === 'single' || q.type === 'multiple') && q.options.length === 0) {
    q.options = [{ key: 'A', text: '' }, { key: 'B', text: '' }];
  }

  const dyn = el('div', { class: 'stack' });

  function renderDynamic() {
    dyn.innerHTML = '';
    // 选项区（单选/多选可编辑；判断若有选项则只读展示）
    if (q.type === 'single' || q.type === 'multiple' || (q.type === 'judge' && q.options.length)) {
      const editable = q.type !== 'judge';
      const optsWrap = el('div', { class: 'stack' }, [el('div', { class: 'muted' }, '选项')]);
      q.options.forEach((opt, idx) => {
        const row = el('div', { class: 'row' }, [
          el('span', { style: 'font-weight:700;width:22px;color:#2563eb' }, opt.key + '.'),
          el('input', {
            class: 'input grow', value: opt.text, placeholder: '选项内容',
            disabled: !editable,
            onInput: (e) => { q.options[idx].text = e.target.value; },
          }),
          editable ? el('button', { class: 'btn btn-sm btn-ghost', onClick: () => {
            q.options = q.options.filter(o => o.key !== opt.key);
            // 清理答案中已不存在的选项
            q.answer = (q.answer || '').split('').filter(c => q.options.some(o => o.key === c)).join('');
            renderDynamic();
          } }, '删除') : null,
        ]);
        optsWrap.appendChild(row);
      });
      if (editable) {
        optsWrap.appendChild(el('button', { class: 'btn btn-sm', onClick: () => {
          q.options.push({ key: nextKey(q.options), text: '' });
          renderDynamic();
        } }, '＋ 添加选项'));
      }
      dyn.appendChild(optsWrap);
    }

    // 答案区
    const ansWrap = el('div', { class: 'stack' }, [el('div', { class: 'muted' }, '答案')]);
    if (q.type === 'single') {
      const radios = el('div', { class: 'row wrap' });
      q.options.forEach(opt => {
        const id = 'ans_' + opt.key;
        radios.appendChild(el('label', { class: 'row', style: 'gap:4px;cursor:pointer' }, [
          el('input', { type: 'radio', name: 'qanswer', value: opt.key, checked: q.answer === opt.key, onChange: (e) => { q.answer = e.target.value; } }),
          el('span', {}, `${opt.key}. ${opt.text || '(空)'}`),
        ]));
      });
      ansWrap.appendChild(radios);
    } else if (q.type === 'multiple') {
      const checks = el('div', { class: 'stack' });
      const selected = new Set((q.answer || '').split(''));
      q.options.forEach(opt => {
        checks.appendChild(el('label', { class: 'row', style: 'gap:6px;cursor:pointer' }, [
          el('input', { type: 'checkbox', value: opt.key, checked: selected.has(opt.key), onChange: (e) => {
            const set = new Set((q.answer || '').split(''));
            if (e.target.checked) set.add(opt.key); else set.delete(opt.key);
            q.answer = [...set].sort().join('');
          } }),
          el('span', {}, `${opt.key}. ${opt.text || '(空)'}`),
        ]));
      });
      ansWrap.appendChild(checks);
    } else if (q.type === 'judge') {
      ansWrap.appendChild(el('div', { class: 'row' }, ['对', '错'].map(v =>
        el('label', { class: 'row', style: 'gap:4px;cursor:pointer' }, [
          el('input', { type: 'radio', name: 'qanswer', value: v, checked: q.answer === v, onChange: (e) => { q.answer = e.target.value; } }),
          el('span', {}, v),
        ])
      )));
    } else {
      ansWrap.appendChild(el(q.type === 'short' ? 'textarea' : 'input', {
        class: q.type === 'short' ? 'textarea' : 'input',
        value: q.answer, placeholder: q.type === 'fill' ? '填空答案（多个空用 | 分隔）' : '参考答案',
        onInput: (e) => { q.answer = e.target.value; },
      }));
    }
    dyn.appendChild(ansWrap);
  }

  // 章节下拉：随科目联动，科目切换时清空章节
  const chapterSelect = el('select', { class: 'select', style: 'max-width:200px' });
  function refreshChapterOptions() {
    const available = chapters.filter(c => c.subjectId === q.subjectId);
    chapterSelect.innerHTML = '';
    chapterSelect.appendChild(el('option', { value: '' }, '未分章节'));
    for (const c of available) {
      chapterSelect.appendChild(el('option', { value: c.id, selected: q.chapterId === c.id }, c.name));
    }
    if (!available.some(c => c.id === q.chapterId)) q.chapterId = '';
    chapterSelect.value = q.chapterId;
  }
  chapterSelect.addEventListener('change', (e) => { q.chapterId = e.target.value; });
  refreshChapterOptions();

  const body = el('div', { class: 'stack' }, [
    el('div', { class: 'row wrap' }, [
      el('label', { class: 'muted' }, '题型'),
      el('select', { class: 'select', style: 'max-width:160px', onChange: (e) => {
        q.type = e.target.value;
        if ((q.type === 'single' || q.type === 'multiple') && q.options.length === 0) {
          q.options = [{ key: 'A', text: '' }, { key: 'B', text: '' }];
        }
        renderDynamic();
      } }, QUESTION_TYPES.map(t => el('option', { value: t.value, selected: q.type === t.value }, t.label))),
      el('label', { class: 'muted' }, '科目'),
      el('select', { class: 'select', style: 'max-width:200px', onChange: (e) => {
        q.subjectId = e.target.value; q.chapterId = ''; refreshChapterOptions();
      } }, [
        el('option', { value: '', selected: !q.subjectId }, '未分类'),
        ...subjects.map(s => el('option', { value: s.id, selected: q.subjectId === s.id }, s.name)),
      ]),
      el('label', { class: 'muted' }, '章节'),
      chapterSelect,
    ]),
    el('div', {}, [el('div', { class: 'muted' }, '题干'), el('textarea', { class: 'textarea', style: 'min-height:70px', value: q.stem, onInput: (e) => { q.stem = e.target.value; } })]),
    dyn,
    el('div', {}, [el('div', { class: 'muted' }, '解析（选填）'), el('textarea', { class: 'textarea', style: 'min-height:60px', value: q.analysis, onInput: (e) => { q.analysis = e.target.value; } })]),
  ]);

  body.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:6px' }, [
    el('button', { class: 'btn', onClick: () => modal.close() }, '取消'),
    el('button', { class: 'btn btn-primary', onClick: async () => {
      if (!q.stem.trim()) { toast('请填写题干', 'error'); return; }
      if ((q.type === 'single' || q.type === 'multiple') && q.options.filter(o => o.text.trim()).length < 2) {
        toast('单选题/多选题至少需要 2 个选项', 'error'); return;
      }
      if ((q.type === 'single' || q.type === 'multiple' || q.type === 'judge') && !q.answer) {
        toast('请设置答案', 'error'); return;
      }
      if (checkDuplicate) {
        try {
          const dup = await checkDuplicate(q);
          if (dup) { toast('题干与选项均相同的题目已存在，已停止添加', 'error'); return; }
        } catch (e) { toast('重复检测失败：' + (e.message || e), 'error'); return; }
      }
      onSave && onSave(q);
      modal.close();
    } }, '保存'),
  ]));

  const modal = openModal(body, { title, width: 640 });
  renderDynamic();
  return modal;
}
