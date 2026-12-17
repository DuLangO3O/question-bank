// js/views/practice.js —— 刷题练习
import { el, toast, bindSpaceKey, QUESTION_TYPES, TYPE_LABEL, typeTag, distributeQuotas, chapterMultiSelect } from '../ui.js?v=21';
import { db } from '../db.js?v=21';
import { getSubjectCache, getChapterCache, subjectName, emit } from '../store.js?v=21';
import { gradeQuestion, formatAnswer, summarizeGrades } from '../grading.js?v=21';

const TYPE_ORDER = QUESTION_TYPES.map(t => t.value); // 固定题型顺序
function emptyQuotas(n = 0) {
  const q = {}; for (const t of TYPE_ORDER) q[t] = n; return q;
}

const state = {
  mode: 'setup',
  questions: [],
  index: 0,
  answers: {},
  graded: {},
  subjectId: '',
  chapterIds: [], // 可多选章节；空数组=全部章节
  scope: 'all', // all=全部题目 | partial=按题型抽一部分
  quotas: emptyQuotas(2), // 每种题型数量；0=不出该题型
  order: 'byType', // random | sequential | byType（先单选后多选）
};

function totalQuota() { return TYPE_ORDER.reduce((n, t) => n + (state.quotas[t] || 0), 0); }

export const practiceView = {
  async mount(container) {
    this.container = container;
    // 每次进入回到设置（避免旧会话残留）
    state.mode = 'setup'; state.questions = []; state.index = 0;
    state.answers = {}; state.graded = {};
    if (this._unbindSpace) this._unbindSpace();
    this._unbindSpace = bindSpaceKey(() => this.handleSpace());
    await this.render();
    return this;
  },

  unmount() {
    if (this._unbindSpace) { this._unbindSpace(); this._unbindSpace = null; }
  },

  // 空格键：答完当前题后快速进入下一题；最后一题则直接完成练习
  handleSpace() {
    if (state.mode !== 'practice') return;
    if (state.index < state.questions.length - 1) {
      state.index++;
      this.render();
    } else {
      this.finish();
    }
  },

  finish() {
    const last = state.questions[state.questions.length - 1];
    if (last && !state.graded[last.id]) {
      toast('请先提交最后一题的答案，再完成练习', 'error');
      return;
    }
    state.mode = 'result';
    this.render();
  },

  async render() {
    const c = this.container;
    c.innerHTML = '';
    this.subjects = getSubjectCache();
    this.chapters = getChapterCache();
    if (state.mode === 'setup') c.appendChild(this.renderSetup());
    else if (state.mode === 'result') c.appendChild(this.renderResult());
    else c.appendChild(this.renderPractice());
  },

  renderSetup() {
    return el('div', {}, [
      el('h1', { class: 'page-title' }, '刷题练习'),
      el('p', { class: 'page-sub' }, '可做全部题目，或按题型随机做一部分；作答后即时判分并显示解析'),
      el('div', { class: 'card pad', style: 'max-width:680px' }, [
        el('div', { class: 'stack' }, [
          el('div', {}, [
            el('div', { class: 'muted', style: 'margin-bottom:6px' }, '选择科目（必选）'),
            el('select', { id: 'p-subject', class: 'select', onChange: (e) => {
              state.subjectId = e.target.value; state.chapterIds = []; this.render();
            } }, [
              el('option', { value: '', selected: !state.subjectId }, '未分类'),
              ...this.subjects.map(s => el('option', { value: s.id, selected: state.subjectId === s.id }, s.name)),
            ]),
          ]),
          el('div', {}, [
            el('div', { class: 'muted', style: 'margin-bottom:6px' }, '选择章节（可多选，同时练习多个章节；不选=该科目全部章节）'),
            chapterMultiSelect(
              (this.chapters || []).filter(c => c.subjectId === state.subjectId),
              state.chapterIds,
              () => { /* 勾选即时生效，不重渲染以免丢失其它输入 */ }
            ),
          ]),
          el('div', {}, [
            el('div', { class: 'muted', style: 'margin-bottom:6px' }, '做题范围'),
            el('div', { class: 'row wrap', style: 'gap:16px' }, [
              ['all', '全部题目（做该条件下所有题）'],
              ['partial', '随机做一部分（按题型指定数量）'],
            ].map(([v, label]) =>
              el('label', { class: 'row', style: 'gap:5px;cursor:pointer' }, [
                el('input', { type: 'radio', name: 'p-scope', value: v, checked: state.scope === v, onChange: (e) => {
                  state.scope = e.target.value; this.render();
                } }),
                el('span', {}, label),
              ])
            )),
          ]),
          state.scope === 'partial' ? el('div', {}, [
            el('div', { class: 'row wrap', style: 'gap:12px;align-items:flex-end' }, [
              el('label', { class: 'field', style: 'min-width:120px' }, [
                el('span', { class: 'lbl' }, '总题量'),
                el('input', { id: 'p-total-input', class: 'input', type: 'number', min: 0, max: 1000, value: totalQuota(), onInput: (e) => {
                  const q = distributeQuotas(e.target.value, state.quotas, TYPE_ORDER);
                  TYPE_ORDER.forEach(t => { state.quotas[t] = q[t]; });
                  // 同步各题型输入框显示
                  TYPE_ORDER.forEach(t => {
                    const input = document.querySelector(`#p-quota-${t}`);
                    if (input) input.value = String(q[t]);
                  });
                  const sum = document.getElementById('p-total');
                  if (sum) sum.textContent = String(totalQuota());
                } }),
              ]),
              el('span', { class: 'muted', style: 'font-size:12px;padding-bottom:8px' }, '改总题量会按比例分摊到各题型；也可单独调整某题型'),
            ]),
            el('div', { class: 'row wrap', style: 'gap:12px;margin-top:8px' }, QUESTION_TYPES.map(t =>
              el('label', { class: 'field', style: 'min-width:110px' }, [
                el('span', { class: 'lbl' }, t.label),
                el('input', { id: `p-quota-${t.value}`, class: 'input', type: 'number', min: 0, max: 200, value: state.quotas[t.value], onInput: (e) => {
                  state.quotas[t.value] = Math.max(0, Math.min(200, parseInt(e.target.value) || 0));
                  const totalInput = document.getElementById('p-total-input');
                  if (totalInput) totalInput.value = String(totalQuota());
                  const sum = document.getElementById('p-total');
                  if (sum) sum.textContent = String(totalQuota());
                } }),
              ])
            )),
            el('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' },
              ['当前共 ', el('strong', { id: 'p-total' }, String(totalQuota())), ' 题（0 = 不出该题型；库存不足时按实际可取数量出题）']),
          ]) : null,
          el('div', {}, [
            el('div', { class: 'muted', style: 'margin-bottom:6px' }, '出题顺序'),
            el('div', { class: 'row wrap', style: 'gap:16px' }, [
              ['random', '随机'], ['byType', '按题型（先单选后多选）'], ['sequential', '题库顺序（可在题库拖拽调整）'],
            ].map(([o, label]) =>
              el('label', { class: 'row', style: 'gap:5px;cursor:pointer' }, [
                el('input', { type: 'radio', name: 'p-order', value: o, checked: state.order === o, onChange: (e) => { state.order = e.target.value; } }),
                el('span', {}, label),
              ])
            )),
          ]),
          el('div', { class: 'row' }, [
            el('button', { class: 'btn btn-primary', onClick: () => this.start() }, '开始练习'),
          ]),
        ]),
      ]),
    ]);
  },

  async start() {
    let drawn, shortages = [];
    if (state.scope === 'all') {
      drawn = await db.questions.query({ subjectId: state.subjectId, chapterIds: state.chapterIds });
    } else {
      if (totalQuota() === 0) { toast('请至少设置一种题型的数量', 'error'); return; }
      const res = await db.questions.randomByQuota({
        subjectId: state.subjectId, chapterIds: state.chapterIds, quotas: state.quotas,
      });
      drawn = res.questions; shortages = res.shortages;
    }
    if (drawn.length === 0) { toast('该条件下没有题目，请先去导入题库', 'error'); return; }
    let qs = drawn;
    if (state.order === 'random') {
      for (let i = qs.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [qs[i], qs[j]] = [qs[j], qs[i]];
      }
    } else if (state.order === 'sequential') {
      // 题库自定义顺序（拖拽后持久化的 manualOrder），未在题库拖拽过的按录入时间
      qs = qs.slice().sort((a, b) => {
        const ao = Number.isFinite(a.manualOrder) ? a.manualOrder : 1e9 + (a.createdAt || 0);
        const bo = Number.isFinite(b.manualOrder) ? b.manualOrder : 1e9 + (b.createdAt || 0);
        return ao - bo;
      });
    } else {
      qs = db.questions.groupByType(qs); // byType：先单选后多选…
    }
    if (shortages.length) {
      const desc = shortages.map(s => `${TYPE_LABEL[s.type]}需${s.want}/仅${s.got}`).join('，');
      toast(`部分题型不足：${desc}`, 'error');
    }
    state.questions = qs;
    state.index = 0;
    state.answers = {};
    state.graded = {};
    state.mode = 'practice';
    await this.render();
  },

  renderPractice() {
    const q = state.questions[state.index];
    const total = state.questions.length;
    const isLast = state.index >= total - 1;
    return el('div', {}, [
      el('div', { class: 'row', style: 'margin-bottom:12px' }, [
        el('button', { class: 'btn btn-sm', onClick: () => { state.mode = 'setup'; this.render(); } }, '← 返回设置'),
        el('div', { class: 'right progress-text' }, `第 ${state.index + 1} / ${total} 题`),
      ]),
      this.questionCard(q),
      el('div', { class: 'row', style: 'justify-content:space-between;margin-top:16px;align-items:center' }, [
        el('button', { class: 'btn', disabled: state.index <= 0, onClick: () => { state.index--; this.render(); } }, '上一题'),
        el('span', { class: 'muted', style: 'font-size:12px' }, '按空格键快速下一题'),
        isLast
          ? el('button', { class: 'btn btn-primary', onClick: () => this.finish() }, '完成练习 · 查看正确率')
          : el('button', { class: 'btn btn-primary', onClick: () => { state.index++; this.render(); } }, '下一题'),
      ]),
    ]);
  },

  restart() {
    state.index = 0;
    state.answers = {};
    state.graded = {};
    state.mode = 'practice';
    this.render();
  },

  // 本次练习中的错题：自动判分答错、或未作答的题。
  // 简答题不自动判分，无法判定对错，不计入错题重做。
  collectWrongQuestions() {
    return summarizeGrades(state.questions, q => state.graded[q.id] || null).items
      .filter(item => item.question.type !== 'short' && (!item.grade || (item.grade.auto && !item.grade.correct)))
      .map(item => item.question);
  },

  // 只重做本次练习里做错或没做的题
  redoWrongs() {
    const wrongs = this.collectWrongQuestions();
    if (!wrongs.length) { toast('本次练习没有需要重做的题目', 'error'); return; }
    state.questions = wrongs;
    state.index = 0;
    state.answers = {};
    state.graded = {};
    state.mode = 'practice';
    this.render();
    toast(`开始重做 ${wrongs.length} 道错题`, 'success');
  },

  renderResult() {
    const summary = summarizeGrades(state.questions, q => state.graded[q.id] || null);
    const wrongs = this.collectWrongQuestions();
    const typeRows = QUESTION_TYPES
      .filter(t => summary.byType[t.value])
      .map(t => {
        const s = summary.byType[t.value];
        return el('div', { class: 'row', style: 'justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(127,127,127,.15)' }, [
          el('span', {}, t.label),
          el('span', { class: 'muted' }, `${s.correct}/${s.autoGradable} · ${s.autoGradable ? s.accuracy + '%' : '—'}`),
        ]);
      });

    return el('div', {}, [
      el('div', { class: 'row', style: 'justify-content:space-between;align-items:center;margin-bottom:12px' }, [
        el('h1', { class: 'page-title' }, '练习完成'),
        el('button', { class: 'btn btn-sm', onClick: () => { state.mode = 'setup'; this.render(); } }, '← 返回设置'),
      ]),
      el('div', { class: 'card pad' }, [
        el('div', { class: 'row wrap', style: 'gap:24px;text-align:center;justify-content:center' }, [
          el('div', {}, [
            el('div', { class: 'stat-num', style: 'font-size:34px' }, `${summary.accuracy}%`),
            el('div', { class: 'muted', style: 'font-size:12px' }, '正确率（自动判分）'),
          ]),
          el('div', {}, [
            el('div', { class: 'stat-num' }, `${summary.correct}/${summary.autoGradable}`),
            el('div', { class: 'muted', style: 'font-size:12px' }, '答对 / 已判分'),
          ]),
          el('div', {}, [
            el('div', { class: 'stat-num' }, String(summary.total)),
            el('div', { class: 'muted', style: 'font-size:12px' }, '本组总题数'),
          ]),
          el('div', {}, [
            el('div', { class: 'stat-num' }, String(summary.unanswered)),
            el('div', { class: 'muted', style: 'font-size:12px' }, '未作答'),
          ]),
        ]),
        summary.selfGraded
          ? el('div', { class: 'muted', style: 'font-size:12px;margin-top:10px;text-align:center' }, `${summary.selfGraded} 道简答题需对照参考答案自评，未计入正确率`)
          : null,
      ]),
      typeRows.length
        ? el('div', { class: 'card pad', style: 'margin-top:12px;max-width:520px' }, [
            el('div', { style: 'font-weight:600;margin-bottom:6px' }, '分题型正确率'),
            ...typeRows,
          ])
        : null,
      el('div', { class: 'row wrap', style: 'margin-top:12px;gap:8px' }, [
        wrongs.length
          ? el('button', { class: 'btn btn-primary', onClick: () => this.redoWrongs() }, `重做错题（${wrongs.length} 题）`)
          : null,
        el('button', { class: 'btn', onClick: () => this.restart() }, '再练一次（本组题目）'),
        el('button', { class: 'btn', onClick: () => { state.mode = 'setup'; this.render(); } }, '重新设置'),
      ]),
      wrongs.length
        ? el('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, '重做范围：本次答错或未作答的自动判分题；简答题需对照参考答案自评，不计入错题重做')
        : null,
      el('h2', { style: 'font-size:15px;margin:18px 0 8px' }, '逐题回顾'),
      el('div', { class: 'stack' }, summary.items.map((item, i) => {
        const q = item.question;
        const g = item.grade;
        const badge = !g
          ? el('span', { class: 'q-badge' }, '未作答')
          : !g.auto
            ? el('span', { class: 'q-badge' }, '需自评')
            : el('span', { class: 'q-badge ' + (g.correct ? 'right' : 'wrong') }, g.correct ? '✔ 正确' : '✘ 错误');
        return el('div', { class: 'card pad' }, [
          el('div', { class: 'row', style: 'margin-bottom:6px' }, [
            typeTag(q.type),
            el('span', { class: 'tag' }, subjectName(q.subjectId)),
            badge,
          ]),
          el('div', { style: 'font-weight:600;line-height:1.7' }, `${i + 1}. ${q.stem}`),
          el('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' },
            `你的答案：${state.answers[q.id] || '（未作答）'}　|　正确答案：${formatAnswer(q)}`),
          q.analysis
            ? el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px' }, `解析：${q.analysis}`)
            : null,
        ]);
      })),
    ]);
  },

  questionCard(q) {
    const graded = state.graded[q.id];
    const userAnswer = state.answers[q.id] || '';

    const card = el('div', { class: 'q-card' }, [
      el('div', { class: 'q-meta' }, [typeTag(q.type), el('span', { class: 'tag' }, subjectName(q.subjectId))]),
      el('div', { class: 'q-stem' }, q.stem),
      this.answerArea(q, graded, userAnswer),
    ]);

    if (graded) {
      const fb = el('div', { class: 'q-feedback ' + (graded.correct ? 'right' : 'wrong') });
      if (!graded.auto) {
        fb.appendChild(el('div', {}, '💡 简答题不自动判分，请对照参考答案自评'));
      } else if (graded.correct) {
        fb.appendChild(el('div', {}, '✅ 回答正确！'));
      } else {
        fb.appendChild(el('div', {}, `❌ 回答错误。正确答案：${formatAnswer(q)}`));
      }
      if (q.analysis) {
        fb.appendChild(el('div', { style: 'margin-top:6px;opacity:.9' }, `解析：${q.analysis}`));
      }
      card.appendChild(fb);
    }
    return card;
  },

  answerArea(q, graded, userAnswer) {
    const wrap = el('div', { class: 'q-options' });
    const setAnswer = (val) => { state.answers[q.id] = val; };

    if (q.type === 'single' || q.type === 'multiple') {
      const correctKeys = new Set((q.answer || '').toUpperCase().match(/[A-Z]/g) || []);
      const selectedKeys = new Set((userAnswer || '').toUpperCase().match(/[A-Z]/g) || []);
      q.options.forEach(opt => {
        const row = el('div', { class: 'q-opt' + (selectedKeys.has(opt.key) ? ' selected' : '') }, [
          el('span', { class: 'key' }, opt.key + '.'),
          el('span', { style: 'flex:1' }, opt.text),
        ]);
        if (graded) {
          if (correctKeys.has(opt.key)) row.classList.add('correct');
          else if (selectedKeys.has(opt.key)) row.classList.add('wrong');
        }
        row.addEventListener('click', () => {
          if (graded) return;
          if (q.type === 'single') {
            setAnswer(opt.key);
            this.submitGrade(q);
          } else {
            const set = new Set((state.answers[q.id] || '').toUpperCase().match(/[A-Z]/g) || []);
            if (set.has(opt.key)) set.delete(opt.key); else set.add(opt.key);
            setAnswer([...set].sort().join(''));
            this.render();
          }
        });
        wrap.appendChild(row);
      });
      if (q.type === 'multiple') {
        wrap.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
          el('button', { class: 'btn btn-primary', disabled: !userAnswer, onClick: () => this.submitGrade(q) }, '提交答案'),
          el('span', { class: 'muted', style: 'font-size:12px' }, userAnswer ? `已选：${userAnswer}` : '请选择'),
        ]));
      }
    } else if (q.type === 'judge') {
      ['对', '错'].forEach(v => {
        const row = el('div', { class: 'q-opt' + (userAnswer === v ? ' selected' : '') }, [
          el('span', { class: 'key' }, v === '对' ? '√' : '×'),
          el('span', { style: 'flex:1' }, v === '对' ? '正确' : '错误'),
        ]);
        if (graded) {
          if (q.answer === v) row.classList.add('correct');
          else if (userAnswer === v) row.classList.add('wrong');
        }
        row.addEventListener('click', () => { if (!graded) { setAnswer(v); this.submitGrade(q); } });
        wrap.appendChild(row);
      });
    } else if (q.type === 'fill') {
      const input = el('input', {
        class: 'input', placeholder: '请输入答案', value: userAnswer, disabled: !!graded,
        onInput: (e) => setAnswer(e.target.value),
        onKeydown: (e) => { if (e.key === 'Enter' && !graded) this.submitGrade(q); },
      });
      // 填空题默认聚焦输入框，可直接打字；判分后不再聚焦
      if (!graded) setTimeout(() => input.focus(), 0);
      wrap.appendChild(input);
      wrap.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
        el('button', { class: 'btn btn-primary', onClick: () => this.submitGrade(q) }, '提交答案'),
      ]));
    } else {
      wrap.appendChild(el('textarea', {
        class: 'textarea', placeholder: '请作答（简答题不自动判分，提交后显示参考答案）', value: userAnswer, disabled: !!graded,
        onInput: (e) => setAnswer(e.target.value),
      }));
      wrap.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
        el('button', { class: 'btn btn-primary', onClick: () => this.submitGrade(q) }, '提交并查看答案'),
      ]));
    }
    return wrap;
  },

  async submitGrade(q) {
    const ua = state.answers[q.id];
    if (q.type !== 'short' && (ua === undefined || ua === '')) { toast('请先作答', 'error'); return; }
    const result = gradeQuestion(q, ua);
    state.graded[q.id] = result;
    if (result.auto && result.correct === false) {
      await db.wrongAnswers.add({ questionId: q.id, subjectId: q.subjectId });
      emit('wrong-changed');
    }
    this.render();
  },
};
