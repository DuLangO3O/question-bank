// js/views/home.js — 首页
import { el } from '../ui.js?v=21';
import { db } from '../db.js?v=21';

const cards = [
  { route: '/import', icon: '📥', title: '导入题库', desc: '粘贴文本或识别图片，一键导入题目' },
  { route: '/bank', icon: '📚', title: '题库管理', desc: '浏览、搜索、编辑和管理你的题目' },
  { route: '/practice', icon: '✏️', title: '刷题练习', desc: '按科目与题型练习，即时判分看解析' },
  { route: '/wrong', icon: '🔁', title: '错题本', desc: '自动收录错题，针对性复习巩固' },
  { route: '/exam', icon: '📝', title: '模拟考试', desc: '限时抽题组卷，交卷出分回顾' },
  { route: '/subjects', icon: '🗂️', title: '科目管理', desc: '添加和管理科目，分类组织题库' },
];

export const home = {
  async mount(container) {
    let stats = { questions: 0, subjects: 0, wrong: 0, exams: 0 };
    try {
      const [q, s, w, e] = await Promise.all([
        db.questions.count(), db.subjects.count(), db.wrongAnswers.count(), db.examRecords.count(),
      ]);
      stats = { questions: q, subjects: s, wrong: w, exams: e };
    } catch (_) { /* db 未就绪时忽略 */ }

    const wrap = el('div', {}, [
      el('h1', { class: 'page-title' }, '题库刷题'),
      el('p', { class: 'page-sub' }, '题库练习工具 · 手机与电脑打开即自动同步，无需登录'),
      el('div', { class: 'row wrap', style: 'gap:12px;margin-bottom:20px' }, [
        statCard('题目总数', stats.questions, '📚'),
        statCard('科目数量', stats.subjects, '🗂️'),
        statCard('错题数量', stats.wrong, '🔁'),
        statCard('模考次数', stats.exams, '📝'),
      ]),
      el('div', { class: 'home-grid' }, cards.map(c =>
        el('a', { class: 'home-card', href: '#' + c.route }, [
          el('div', { class: 'icon' }, c.icon),
          el('div', { class: 'title' }, c.title),
          el('div', { class: 'desc' }, c.desc),
        ])
      )),
    ]);
    container.appendChild(wrap);
    return this;
  },
};

function statCard(label, value, icon) {
  return el('div', { class: 'card pad', style: 'flex:1;min-width:140px;display:flex;align-items:center;gap:12px' }, [
    el('div', { style: 'font-size:26px' }, icon),
    el('div', {}, [
      el('div', { style: 'font-size:22px;font-weight:700' }, String(value)),
      el('div', { class: 'muted', style: 'font-size:12px' }, label),
    ]),
  ]);
}
