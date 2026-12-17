// js/views/wrong.js —— 错题本
import { el, toast, confirmDialog, QUESTION_TYPES, typeTag } from '../ui.js?v=21';
import { db } from '../db.js?v=21';
import { getSubjectCache, subjectName, emit } from '../store.js?v=21';
import { gradeQuestion, formatAnswer } from '../grading.js?v=21';

const state = { expandedId: null, answers: {}, graded: {}, subjectId: '', type: '' };

export const wrongView = {
  async mount(container) {
    this.container = container;
    this.subjects = getSubjectCache();
    this.map = {}; // questionId -> question
    state.expandedId = null; state.answers = {}; state.graded = {};
    await this.render();
    return this;
  },

  async loadWrong() {
    const wrongs = await db.wrongAnswers.list();
    const ids = wrongs.map(w => w.questionId);
    const allQ = await db.questions.list();
    this.map = {};
    for (const q of allQ) this.map[q.id] = q;
    // 按错题记录顺序，过滤掉已被删除的题目
    this.wrongs = wrongs.filter(w => this.map[w.questionId]);
  },

  getFiltered() {
    return this.wrongs.filter(w => {
      const q = this.map[w.questionId];
      if (!q) return false;
      if (state.subjectId && q.subjectId !== state.subjectId) return false;
      if (state.type && q.type !== state.type) return false;
      return true;
    });
  },

  async render() {
    await this.loadWrong();
    const c = this.container;
    c.innerHTML = '';
    const filtered = this.getFiltered();

    const toolbar = el('div', { class: 'toolbar' }, [
      el('select', { class: 'select', style: 'max-width:160px', onChange: (e) => { state.subjectId = e.target.value; this.render(); } }, [
        el('option', { value: '', selected: !state.subjectId }, '全部科目'),
        ...this.subjects.map(s => el('option', { value: s.id, selected: state.subjectId === s.id }, s.name)),
      ]),
      el('select', { class: 'select', style: 'max-width:140px', onChange: (e) => { state.type = e.target.value; this.render(); } }, [
        el('option', { value: '', selected: !state.type }, '全部题型'),
        ...QUESTION_TYPES.map(t => el('option', { value: t.value, selected: state.type === t.value }, t.label)),
      ]),
      el('span', { class: 'right muted' }, `共 ${filtered.length} 道错题`),
    ]);

    const body = filtered.length === 0
      ? el('div', { class: 'card pad' }, el('div', { class: 'empty' }, [
          el('div', { class: 'big' }, '🎉'),
          el('div', {}, '错题本为空，继续加油！'),
        ]))
      : el('div', { class: 'stack' }, filtered.map(w => this.item(this.map[w.questionId])));

    c.appendChild(el('div', {}, [
      el('h1', { class: 'page-title' }, '错题本'),
      el('p', { class: 'page-sub' }, '练习中答错的题自动收录到这里；点击「重做」作答后才显示正确答案与解析，答对后可标记掌握'),
      toolbar, body,
    ]));
  },

  item(q) {
    const expanded = state.expandedId === q.id;
    const graded = state.graded[q.id];
    const card = el('div', { class: 'card pad' }, [
      el('div', { class: 'row', style: 'margin-bottom:8px' }, [
        typeTag(q.type),
        el('span', { class: 'tag' }, subjectName(q.subjectId)),
        el('div', { class: 'right row', style: 'gap:6px' }, [
          el('button', { class: 'btn btn-sm', onClick: () => { state.expandedId = expanded ? null : q.id; this.render(); } }, expanded ? '收起' : '重做'),
          el('button', { class: 'btn btn-sm btn-danger', onClick: () => this.master(q) }, '标记已掌握'),
        ]),
      ]),
      el('div', { style: 'font-weight:600;line-height:1.7' }, q.stem),
      graded
        ? null
        : el('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, expanded
            ? '提交答案后显示正确答案与解析'
            : '点击「重做」作答后显示正确答案与解析'),
    ]);
    if (expanded) card.appendChild(this.redoArea(q, graded));
    return card;
  },

  redoArea(q, graded) {
    const userAnswer = state.answers[q.id] || '';
    const wrap = el('div', { class: 'q-options', style: 'margin-top:12px' });
    const set = (v) => { state.answers[q.id] = v; };

    if (q.type === 'single' || q.type === 'multiple') {
      const selected = new Set((userAnswer || '').toUpperCase().match(/[A-Z]/g) || []);
      q.options.forEach(opt => {
        const row = el('div', { class: 'q-opt' + (selected.has(opt.key) ? ' selected' : '') }, [
          el('span', { class: 'key' }, opt.key + '.'), el('span', { style: 'flex:1' }, opt.text),
        ]);
        if (graded) {
          const correct = new Set((q.answer || '').toUpperCase().match(/[A-Z]/g) || []);
          if (correct.has(opt.key)) row.classList.add('correct');
          else if (selected.has(opt.key)) row.classList.add('wrong');
        }
        row.addEventListener('click', () => {
          if (graded) return;
          if (q.type === 'single') { set(opt.key); this.submitRedo(q); }
          else {
            const s = new Set((state.answers[q.id] || '').toUpperCase().match(/[A-Z]/g) || []);
            if (s.has(opt.key)) s.delete(opt.key); else s.add(opt.key);
            set([...s].sort().join('')); this.render();
          }
        });
        wrap.appendChild(row);
      });
      if (q.type === 'multiple') wrap.appendChild(el('div', { class: 'row', style: 'margin-top:6px' }, [
        el('button', { class: 'btn btn-sm btn-primary', onClick: () => this.submitRedo(q) }, '提交'),
      ]));
    } else if (q.type === 'judge') {
      ['对', '错'].forEach(v => {
        const row = el('div', { class: 'q-opt' + (userAnswer === v ? ' selected' : '') }, [
          el('span', { class: 'key' }, v === '对' ? '√' : '×'), el('span', { style: 'flex:1' }, v === '对' ? '正确' : '错误'),
        ]);
        if (graded) { if (q.answer === v) row.classList.add('correct'); else if (userAnswer === v) row.classList.add('wrong'); }
        row.addEventListener('click', () => { if (!graded) { set(v); this.submitRedo(q); } });
        wrap.appendChild(row);
      });
    } else if (q.type === 'fill') {
      const input = el('input', { class: 'input', placeholder: '输入答案', value: userAnswer, disabled: !!graded, onInput: (e) => set(e.target.value) });
      // 填空题默认聚焦输入框，可直接打字；判分后不再聚焦
      if (!graded) setTimeout(() => input.focus(), 0);
      wrap.appendChild(input);
      wrap.appendChild(el('div', { class: 'row', style: 'margin-top:6px' }, [el('button', { class: 'btn btn-sm btn-primary', onClick: () => this.submitRedo(q) }, '提交')]));
    } else {
      wrap.appendChild(el('textarea', { class: 'textarea', style: 'min-height:60px', value: userAnswer, disabled: !!graded, onInput: (e) => set(e.target.value) }));
      wrap.appendChild(el('div', { class: 'row', style: 'margin-top:6px' }, [el('button', { class: 'btn btn-sm btn-primary', onClick: () => this.submitRedo(q) }, '提交')]));
    }

    if (graded) {
      const fb = el('div', { class: 'q-feedback ' + (graded.correct ? 'right' : 'wrong'), style: 'margin-top:10px' });
      if (!graded.auto) fb.appendChild(el('div', {}, '简答题不自动判分，请对照下方参考答案自评；确认掌握后点「标记已掌握」'));
      else if (graded.correct) fb.appendChild(el('div', {}, '✅ 回答正确！可点「标记已掌握」移出错题本'));
      else fb.appendChild(el('div', {}, '❌ 回答错误，再想想～'));
      wrap.appendChild(fb);
      wrap.appendChild(el('div', { class: 'muted', style: 'font-size:12px;margin-top:8px' },
        `${q.type === 'short' ? '参考答案' : '正确答案'}：${formatAnswer(q)}`));
      if (q.analysis) {
        wrap.appendChild(el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px' }, `解析：${q.analysis}`));
      }
    }
    return wrap;
  },

  async submitRedo(q) {
    const ua = state.answers[q.id];
    if (q.type !== 'short' && !ua) { toast('请先作答', 'error'); return; }
    state.graded[q.id] = gradeQuestion(q, ua);
    await this.render();
  },

  async master(q) {
    const ok = await confirmDialog(`确认已掌握这道题？将从错题本移除（题库中保留）。\n\n${q.stem.slice(0, 50)}`, { title: '标记已掌握', okText: '已掌握' });
    if (!ok) return;
    await db.wrongAnswers.remove(q.id);
    emit('wrong-changed');
    toast('已移出错题本', 'success');
    await this.render();
  },
};
