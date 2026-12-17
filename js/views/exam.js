// js/views/exam.js —— 模拟考试
import { el, toast, bindSpaceKey, confirmDialog, QUESTION_TYPES, TYPE_LABEL, typeTag, distributeQuotas, chapterMultiSelect } from '../ui.js?v=21';
import { db } from '../db.js?v=21';
import { getSubjectCache, getChapterCache, subjectName } from '../store.js?v=21';
import { gradeQuestion, formatAnswer, summarizeGrades } from '../grading.js?v=21';

const TYPE_ORDER = QUESTION_TYPES.map(t => t.value); // 固定题型顺序

function emptyQuotas(n = 0) {
  const q = {}; for (const t of TYPE_ORDER) q[t] = n; return q;
}

const state = {
  phase: 'setup', // setup | taking | result
  subjectId: '', chapterIds: [], duration: 10, // chapterIds 可多选；空=全部章节
  scope: 'all', // all=全部题目 | partial=按题型抽一部分
  quotas: emptyQuotas(2), // 每种题型数量：单选/多选/判断/填空/简答
  questions: [], answers: {}, idx: 0,
  deadline: 0, remain: 0, timer: null,
  result: null, records: [],
};

function totalQuota() { return TYPE_ORDER.reduce((n, t) => n + (state.quotas[t] || 0), 0); }

function fmtTime(s) {
  s = Math.max(0, Math.ceil(s));
  const m = Math.floor(s / 60), r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const examView = {
  async mount(container) {
    this.container = container;
    this.subjects = getSubjectCache();
    this.chapters = getChapterCache();
    state.phase = 'setup'; state.questions = []; state.answers = {}; state.idx = 0;
    state.result = null; state.subjectId = ''; state.chapterIds = [];
    this.stopTimer();
    if (this._unbindSpace) this._unbindSpace();
    this._unbindSpace = bindSpaceKey(() => this.handleSpace());
    await this.render();
    return this;
  },

  unmount() {
    this.stopTimer();
    if (this._unbindSpace) { this._unbindSpace(); this._unbindSpace = null; }
  },

  // 空格键：答题中快速下一题；最后一题则交卷
  handleSpace() {
    if (state.phase !== 'taking') return;
    if (state.idx < state.questions.length - 1) {
      state.idx++;
      this.render();
    } else {
      this.submitExam(false);
    }
  },

  stopTimer() { if (state.timer) { clearInterval(state.timer); state.timer = null; } },

  async render() {
    const token = (this._renderToken = (this._renderToken || 0) + 1);
    const c = this.container; c.innerHTML = '';
    // 答题中不需要读历史记录，避免异步渲染与空格快速翻页交错
    if (state.phase === 'setup') {
      state.records = (await db.examRecords.list()).slice().sort((a, b) => b.createdAt - a.createdAt);
    }
    if (token !== this._renderToken) return;
    if (state.phase === 'setup') this.renderSetup(c);
    else if (state.phase === 'taking') this.renderTaking(c);
    else this.renderResult(c);
  },

  // ---------- 设置 ----------
  renderSetup(c) {
    c.appendChild(el('div', {}, [
      el('h1', { class: 'page-title' }, '模拟考试'),
      el('p', { class: 'page-sub' }, '可做全部题目或随机组卷、限时答题、交卷出分并保存记录'),

      el('div', { class: 'card pad' }, [
        el('div', { class: 'row', style: 'gap:12px;flex-wrap:wrap;align-items:flex-end' }, [
          el('label', { class: 'field', style: 'min-width:160px' }, [
            el('span', { class: 'lbl' }, '科目'),
            el('select', { class: 'select', onChange: (e) => {
              state.subjectId = e.target.value; state.chapterIds = []; this.render();
            } }, [
              el('option', { value: '', selected: !state.subjectId }, '全部科目'),
              ...this.subjects.map(s => el('option', { value: s.id, selected: state.subjectId === s.id }, s.name)),
            ]),
          ]),
          el('label', { class: 'field', style: 'min-width:140px' }, [
            el('span', { class: 'lbl' }, '时长（分钟，0=不限时）'),
            el('input', { class: 'input', type: 'number', min: 0, max: 600, value: state.duration, onInput: (e) => { state.duration = Math.max(0, parseInt(e.target.value) || 0); } }),
          ]),
        ]),
        el('div', { class: 'field', style: 'margin-top:12px' }, [
          el('span', { class: 'lbl' }, '章节（可多选，同时考多个章节；不选=该科目全部章节）'),
          chapterMultiSelect(
            (this.chapters || []).filter(c => c.subjectId === state.subjectId),
            state.chapterIds,
            () => { /* 勾选即时生效，不重渲染以免丢失时长/题量输入 */ }
          ),
        ]),
        el('div', { class: 'field', style: 'margin-top:12px' }, [
          el('span', { class: 'lbl' }, '做题范围'),
          el('div', { class: 'row wrap', style: 'gap:16px;margin-top:4px' }, [
            ['all', '全部题目（考该条件下所有题）'],
            ['partial', '随机做一部分（按题型指定数量）'],
          ].map(([v, label]) =>
            el('label', { class: 'row', style: 'gap:5px;cursor:pointer' }, [
              el('input', { type: 'radio', name: 'e-scope', value: v, checked: state.scope === v, onChange: (e) => {
                state.scope = e.target.value; this.render();
              } }),
              el('span', {}, label),
            ])
          )),
        ]),
        state.scope === 'partial' ? el('div', { class: 'field', style: 'margin-top:12px' }, [
          el('div', { class: 'row wrap', style: 'gap:12px;align-items:flex-end' }, [
            el('label', { class: 'field', style: 'min-width:120px' }, [
              el('span', { class: 'lbl' }, '总题量'),
              el('input', { id: 'exam-total-input', class: 'input', type: 'number', min: 0, max: 1000, value: totalQuota(), onInput: (e) => {
                const q = distributeQuotas(e.target.value, state.quotas, TYPE_ORDER);
                TYPE_ORDER.forEach(t => { state.quotas[t] = q[t]; });
                TYPE_ORDER.forEach(t => {
                  const input = document.querySelector(`#exam-quota-${t}`);
                  if (input) input.value = String(q[t]);
                });
                const sum = document.getElementById('exam-total');
                if (sum) sum.textContent = String(totalQuota());
              } }),
            ]),
            el('span', { class: 'muted', style: 'font-size:12px;padding-bottom:8px' }, '改总题量会按比例分摊到各题型；也可单独调整某题型'),
          ]),
          el('span', { class: 'lbl', style: 'margin-top:8px;display:block' }, '每种题型的数量（按 单选→多选→判断→填空→简答 顺序排列）'),
          el('div', { class: 'row wrap', style: 'gap:12px;margin-top:4px' }, QUESTION_TYPES.map(t =>
            el('label', { class: 'field', style: 'min-width:110px' }, [
              el('span', { class: 'lbl' }, t.label),
              el('input', { id: `exam-quota-${t.value}`, class: 'input', type: 'number', min: 0, max: 200, value: state.quotas[t.value], onInput: (e) => {
                state.quotas[t.value] = Math.max(0, Math.min(200, parseInt(e.target.value) || 0));
                const totalInput = document.getElementById('exam-total-input');
                if (totalInput) totalInput.value = String(totalQuota());
                const sum = document.getElementById('exam-total');
                if (sum) sum.textContent = String(totalQuota());
              } }),
            ])
          )),
          el('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' },
            ['当前共 ', el('strong', { id: 'exam-total' }, String(totalQuota())), ' 题（0 = 不出该题型；库存不足时按实际可取数量出题并提示）']),
        ]) : null,
        el('div', { class: 'row', style: 'margin-top:14px;justify-content:flex-end' }, [
          el('button', { class: 'btn btn-primary', onClick: () => this.startExam() }, '开始考试'),
        ]),
      ]),

      el('h2', { style: 'font-size:15px;margin:20px 0 8px' }, `历史记录（${state.records.length}）`),
      state.records.length === 0
        ? el('div', { class: 'card pad' }, el('div', { class: 'empty muted' }, '暂无考试记录'))
        : el('div', { class: 'stack' }, state.records.map((r, i) => el('div', { class: 'card pad row', style: 'align-items:center' }, [
            el('div', { style: 'flex:1' }, [
              el('div', { style: 'font-weight:600' }, `${new Date(r.createdAt).toLocaleString()} · ${subjectName(r.subjectId) || '全部科目'} · ${r.total} 题`),
              el('div', { class: 'muted', style: 'font-size:12px' }, `得分 ${r.correct}/${r.total} · 正确率 ${r.accuracy}%${r.durationSec ? ` · 限时 ${Math.round(r.durationSec/60)} 分钟` : ''}`),
            ]),
            el('button', { class: 'btn btn-sm', onClick: () => this.reviewRecord(i) }, '查看答卷'),
            el('button', { class: 'btn btn-sm btn-danger', style: 'margin-left:6px', onClick: () => this.deleteRecord(r.id) }, '删除'),
          ]))),
    ]));
  },

  async startExam() {
    let qs, shortages = [];
    if (state.scope === 'all') {
      qs = await db.questions.query({ subjectId: state.subjectId, chapterIds: state.chapterIds });
      qs = db.questions.groupByType(qs); // 按题型顺序（先单选后多选…）
    } else {
      if (totalQuota() === 0) { toast('请至少设置一种题型的数量', 'error'); return; }
      const opts = { quotas: state.quotas };
      if (state.subjectId) opts.subjectId = state.subjectId;
      if (state.chapterIds.length) opts.chapterIds = state.chapterIds;
      const res = await db.questions.randomByQuota(opts);
      qs = res.questions; shortages = res.shortages;
    }
    if (!qs.length) { toast('题库中没有符合条件的题目', 'error'); return; }
    if (shortages.length) {
      const desc = shortages.map(s => `${TYPE_LABEL[s.type]}需${s.want}题/仅${s.got}题`).join('，');
      toast(`部分题型不足：${desc}`, 'error');
    }
    state.questions = qs;
    state.answers = {};
    state.idx = 0;
    state.phase = 'taking';
    state.remain = state.duration * 60;
    state.deadline = state.duration > 0 ? Date.now() + state.duration * 60 * 1000 : 0;
    this.startTimer();
    await this.render();
  },

  startTimer() {
    this.stopTimer();
    if (!state.deadline) return;
    const tick = () => {
      const rem = (state.deadline - Date.now()) / 1000;
      state.remain = rem;
      const el2 = document.getElementById('exam-timer');
      if (el2) { el2.textContent = fmtTime(rem); el2.classList.toggle('danger', rem < 60); }
      if (rem <= 0) { this.stopTimer(); this.submitExam(true); }
    };
    tick();
    state.timer = setInterval(tick, 1000);
  },

  // ---------- 答题 ----------
  renderTaking(c) {
    const q = state.questions[state.idx];
    const total = state.questions.length;
    const isLast = state.idx >= total - 1;
    const answered = Object.values(state.answers).filter(v => v !== undefined && v !== '').length;

    c.appendChild(el('div', {}, [
      el('div', { class: 'card pad row', style: 'align-items:center;margin-bottom:12px' }, [
        el('div', { style: 'flex:1' }, [
          el('div', { class: 'muted', style: 'font-size:12px' }, `第 ${state.idx + 1} / ${total} 题 · 已答 ${answered}`),
        ]),
        state.deadline ? el('div', { id: 'exam-timer', class: 'exam-timer', style: 'font-size:20px;font-weight:700;font-variant-numeric:tabular-nums' }, fmtTime(state.remain)) : null,
        el('button', { class: 'btn btn-sm btn-primary', style: 'margin-left:12px', onClick: () => this.submitExam(false) }, '交卷'),
      ]),
      this.renderQuestion(q),
      el('div', { class: 'row', style: 'justify-content:space-between;margin-top:14px;align-items:center' }, [
        el('button', { class: 'btn', disabled: state.idx === 0, onClick: () => { state.idx--; this.render(); } }, '上一题'),
        el('span', { class: 'muted', style: 'font-size:12px' }, '按空格键快速下一题'),
        isLast
          ? el('button', { class: 'btn btn-primary', onClick: () => this.submitExam(false) }, '交卷 · 查看正确率')
          : el('button', { class: 'btn', onClick: () => { state.idx++; this.render(); } }, '下一题'),
      ]),
    ]));
  },

  renderQuestion(q) {
    const ua = state.answers[q.id] || '';
    const card = el('div', { class: 'card pad' }, [
      el('div', { class: 'row', style: 'margin-bottom:8px' }, [
        typeTag(q.type),
        el('span', { class: 'tag' }, subjectName(q.subjectId)),
      ]),
      el('div', { style: 'font-weight:600;font-size:15px;line-height:1.8' }, q.stem),
    ]);
    const opts = el('div', { class: 'q-options', style: 'margin-top:12px' });

    if (q.type === 'single' || q.type === 'multiple') {
      const sel = new Set((ua || '').toUpperCase().match(/[A-Z]/g) || []);
      q.options.forEach(o => {
        const row = el('div', { class: 'q-opt' + (sel.has(o.key) ? ' selected' : '') }, [
          el('span', { class: 'key' }, o.key + '.'), el('span', { style: 'flex:1' }, o.text),
        ]);
        row.addEventListener('click', () => {
          if (q.type === 'single') { state.answers[q.id] = o.key; this.render(); }
          else { const s = new Set((state.answers[q.id] || '').toUpperCase().match(/[A-Z]/g) || []); s.has(o.key) ? s.delete(o.key) : s.add(o.key); state.answers[q.id] = [...s].sort().join(''); this.render(); }
        });
        opts.appendChild(row);
      });
    } else if (q.type === 'judge') {
      ['对', '错'].forEach(v => {
        const row = el('div', { class: 'q-opt' + (ua === v ? ' selected' : '') }, [
          el('span', { class: 'key' }, v === '对' ? '√' : '×'), el('span', { style: 'flex:1' }, v === '对' ? '正确' : '错误'),
        ]);
        row.addEventListener('click', () => { state.answers[q.id] = v; this.render(); });
        opts.appendChild(row);
      });
    } else if (q.type === 'fill') {
      const input = el('input', { class: 'input', placeholder: '输入答案', value: ua, onInput: (e) => { state.answers[q.id] = e.target.value; } });
      // 填空题默认聚焦输入框，可直接打字
      setTimeout(() => input.focus(), 0);
      opts.appendChild(input);
    } else {
      opts.appendChild(el('textarea', { class: 'textarea', style: 'min-height:80px', value: ua, onInput: (e) => { state.answers[q.id] = e.target.value; } }));
    }
    card.appendChild(opts);
    return card;
  },

  async submitExam(auto) {
    if (!auto) {
      const unanswered = state.questions.filter(q => !state.answers[q.id]).length;
      const ok = await confirmDialog(unanswered > 0 ? `还有 ${unanswered} 题未作答，确认交卷？` : '确认交卷？', { title: '交卷', okText: '交卷' });
      if (!ok) return;
    } else {
      toast('考试时间到，自动交卷', '');
    }
    this.stopTimer();

    // 判分 + 记录（自包含题目快照，便于历史回顾）
    const snapshot = state.questions.map(q => ({ id: q.id, type: q.type, stem: q.stem, options: q.options, answer: q.answer, analysis: q.analysis, subjectId: q.subjectId }));
    const summary = summarizeGrades(state.questions, q => gradeQuestion(q, state.answers[q.id] || ''));
    const details = summary.items.map(({ question, grade }) => ({
      questionId: question.id,
      userAnswer: state.answers[question.id] || '',
      correct: grade ? grade.correct : null,
      auto: grade ? grade.auto : false,
    }));
    const { correct, accuracy, total } = summary;
    const record = {
      id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
      createdAt: Date.now(),
      subjectId: state.subjectId,
      scope: state.scope,
      quotas: { ...state.quotas },
      total, correct, accuracy,
      durationSec: state.duration * 60,
      questions: snapshot,
      details,
    };
    await db.examRecords.add(record);
    state.result = record;
    state.phase = 'result';
    await this.render();
  },

  // ---------- 结果 / 回顾 ----------
  renderResult(c) {
    const r = state.result;
    if (!r) { state.phase = 'setup'; this.render(); return; }
    const autoGradable = r.details.filter(d => d.auto).length;

    c.appendChild(el('div', {}, [
      el('div', { class: 'row', style: 'justify-content:space-between;align-items:center' }, [
        el('h1', { class: 'page-title' }, '考试结果'),
        el('button', { class: 'btn btn-sm', onClick: () => { state.phase = 'setup'; state.result = null; this.render(); } }, '返回考试'),
      ]),
      el('div', { class: 'card pad' }, [
        el('div', { class: 'row', style: 'flex-wrap:wrap;gap:24px;text-align:center' }, [
          el('div', {}, [el('div', { class: 'stat-num' }, `${r.correct}/${r.total}`), el('div', { class: 'muted', style: 'font-size:12px' }, '得分（题）')]),
          el('div', {}, [el('div', { class: 'stat-num' }, `${r.accuracy}%`), el('div', { class: 'muted', style: 'font-size:12px' }, `正确率（自动判分 ${autoGradable} 题）`)]),
          el('div', {}, [el('div', { class: 'stat-num' }, `${new Date(r.createdAt).toLocaleString()}`), el('div', { class: 'muted', style: 'font-size:12px' }, '交卷时间')]),
        ]),
      ]),
      el('h2', { style: 'font-size:15px;margin:16px 0 8px' }, '答卷回顾'),
      el('div', { class: 'stack' }, r.questions.map((q, i) => {
        const d = r.details[i];
        return el('div', { class: 'card pad' }, [
          el('div', { class: 'row', style: 'margin-bottom:6px' }, [
            typeTag(q.type),
            el('span', { class: 'tag' }, subjectName(q.subjectId)),
            d.auto
              ? el('span', { class: 'q-badge ' + (d.correct ? 'right' : 'wrong') }, d.correct ? '✔ 正确' : '✘ 错误')
              : el('span', { class: 'q-badge' }, '未自动判分'),
          ]),
          el('div', { style: 'font-weight:600;line-height:1.7' }, `${i + 1}. ${q.stem}`),
          el('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, `你的答案：${d.userAnswer ? formatUserAnswer(q.type, d.userAnswer) : '（未作答）'}　|　正确答案：${formatAnswer(q)}`),
          q.analysis ? el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px' }, `解析：${q.analysis}`) : null,
        ]);
      })),
    ]));
  },

  reviewRecord(i) {
    state.result = state.records[i];
    state.phase = 'result';
    this.render();
  },

  async deleteRecord(id) {
    const ok = await confirmDialog('删除这条考试记录？', { title: '删除记录', okText: '删除' });
    if (!ok) return;
    // examRecords 没有 remove，直接通过 db 底层？用 list+add 重建成本高；提供 remove
    await db.examRecords.remove(id);
    toast('已删除', 'success');
    this.render();
  },
};

function formatUserAnswer(type, ua) {
  if (type === 'judge') return ua === '对' ? '正确' : ua === '错' ? '错误' : ua;
  return ua;
}
