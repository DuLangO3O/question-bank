// js/views/subjects.js — 科目与章节管理
import { el, toast, openModal, confirmDialog } from '../ui.js?v=20';
import { db } from '../db.js?v=20';
import { emit, setSubjectCache, setChapterCache } from '../store.js?v=20';

export const subjectsView = {
  async mount(container) {
    this.container = container;
    this.expanded = new Set();
    await this.render();
    return this;
  },

  async render() {
    const c = this.container;
    c.innerHTML = '';
    const subjects = await db.subjects.list();
    const chapters = await db.chapters.list();
    setSubjectCache(subjects);
    setChapterCache(chapters);
    const allQ = await db.questions.list();
    const qCountBySubject = {}, qCountByChapter = {};
    for (const q of allQ) {
      if (q.subjectId) qCountBySubject[q.subjectId] = (qCountBySubject[q.subjectId] || 0) + 1;
      if (q.chapterId) qCountByChapter[q.chapterId] = (qCountByChapter[q.chapterId] || 0) + 1;
    }

    c.appendChild(el('div', {}, [
      el('h1', { class: 'page-title' }, '科目管理'),
      el('p', { class: 'page-sub' }, '管理科目与章节：先建科目，再在科目下添加章节（如「马原 → 第一章」），导入题目时可选章节'),
      el('div', { class: 'row', style: 'margin-bottom:14px' }, [
        el('button', { class: 'btn btn-primary', onClick: () => this.editSubject(null) }, '＋ 新增科目'),
      ]),
      subjects.length === 0
        ? el('div', { class: 'card pad' }, el('div', { class: 'empty' }, [
            el('div', { class: 'big' }, '🗂️'),
            el('div', {}, '还没有科目，点击「新增科目」开始添加'),
          ]))
        : el('div', { class: 'card' }, el('div', { class: 'list' },
            subjects.map(s => this.subjectBlock(s, chapters, qCountBySubject, qCountByChapter))
          )),
    ]));
  },

  subjectBlock(s, chapters, qCountBySubject, qCountByChapter) {
    const chs = chapters.filter(c => c.subjectId === s.id);
    const expanded = this.expanded.has(s.id);
    const wrap = el('div', { class: 'list-item', style: 'flex-direction:column;gap:0' }, [
      el('div', { class: 'row', style: 'width:100%' }, [
        el('button', {
          class: 'btn btn-sm btn-ghost', style: 'width:24px;padding:0',
          onClick: () => { if (expanded) this.expanded.delete(s.id); else this.expanded.add(s.id); this.render(); },
        }, expanded ? '▾' : '▸'),
        el('div', { style: 'flex:1' }, [
          el('div', { style: 'font-weight:600;font-size:15px' }, s.name),
          el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px' },
            `${qCountBySubject[s.id] || 0} 道题 · ${chs.length} 个章节`),
        ]),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn btn-sm', onClick: () => this.editChapter(s, null) }, '＋ 章节'),
          el('button', { class: 'btn btn-sm', onClick: () => this.editSubject(s) }, '编辑'),
          el('button', { class: 'btn btn-sm btn-danger', onClick: () => this.deleteSubject(s, qCountBySubject[s.id] || 0, chs.length) }, '删除'),
        ]),
      ]),
    ]);
    if (expanded) {
      wrap.appendChild(el('div', { style: 'width:100%;padding:8px 0 4px 34px' },
        chs.length === 0
          ? el('div', { class: 'muted', style: 'font-size:13px;padding:8px 0' }, '暂无章节，点「＋ 章节」添加，如：第一章')
          : el('div', { class: 'stack' }, chs.map(ch => el('div', { class: 'row', style: 'gap:8px;padding:5px 0' }, [
              el('span', { style: 'flex:1;font-size:14px' }, ch.name),
              el('span', { class: 'muted', style: 'font-size:12px' }, `${qCountByChapter[ch.id] || 0} 题`),
              el('button', { class: 'btn btn-sm btn-ghost', onClick: () => this.editChapter(s, ch) }, '改'),
              el('button', { class: 'btn btn-sm btn-ghost btn-danger', onClick: () => this.deleteChapter(ch) }, '删'),
            ])))
      ));
    }
    return wrap;
  },

  editSubject(subject) {
    const isEdit = !!subject;
    const input = el('input', { class: 'input', value: subject ? subject.name : '', placeholder: '请输入科目名称，如：马克思主义基本原理' });
    const body = el('div', { class: 'stack' }, [
      el('label', { class: 'muted' }, '科目名称'), input,
    ]);
    const { close } = openModal(body, { title: isEdit ? '编辑科目' : '新增科目' });
    setTimeout(() => input.focus(), 50);
    const save = async () => {
      const name = input.value.trim();
      if (!name) { toast('请输入科目名称', 'error'); return; }
      if (isEdit) { await db.subjects.update(subject.id, { name }); toast('已更新'); }
      else { const rec = await db.subjects.add({ name }); this.expanded.add(rec.id); toast('已添加'); }
      close(); emit('subjects-changed'); await this.render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    body.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:8px' }, [
      el('button', { class: 'btn', onClick: close }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, isEdit ? '保存' : '添加'),
    ]));
  },

  editChapter(subject, chapter) {
    const isEdit = !!chapter;
    const input = el('input', { class: 'input', value: chapter ? chapter.name : '', placeholder: '请输入章节名称，如：第一章 物质世界与实践' });
    const body = el('div', { class: 'stack' }, [
      el('div', { class: 'muted' }, `科目：${subject.name}`),
      el('label', { class: 'muted' }, '章节名称'), input,
    ]);
    const { close } = openModal(body, { title: isEdit ? '编辑章节' : '新增章节' });
    setTimeout(() => input.focus(), 50);
    const save = async () => {
      const name = input.value.trim();
      if (!name) { toast('请输入章节名称', 'error'); return; }
      if (isEdit) { await db.chapters.update(chapter.id, { name }); toast('已更新'); }
      else { await db.chapters.add({ subjectId: subject.id, name }); this.expanded.add(subject.id); toast('已添加章节'); }
      close(); emit('chapters-changed'); await this.render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    body.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:8px' }, [
      el('button', { class: 'btn', onClick: close }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, isEdit ? '保存' : '添加'),
    ]));
  },

  async deleteChapter(chapter) {
    const n = (await db.questions.list()).filter(q => q.chapterId === chapter.id).length;
    const msg = n > 0
      ? `章节「${chapter.name}」下有 ${n} 道题。删除后这些题目将变为「未分章节」（题目本身保留）。确认删除？`
      : `确认删除章节「${chapter.name}」吗？`;
    const ok = await confirmDialog(msg, { title: '删除章节', okText: '删除', danger: true });
    if (!ok) return;
    await db.chapters.remove(chapter.id);
    emit('chapters-changed');
    toast('已删除章节');
    await this.render();
  },

  async deleteSubject(subject, qCount, chCount) {
    const parts = [];
    if (qCount > 0) parts.push(`${qCount} 道题将归入「未分类」`);
    if (chCount > 0) parts.push(`${chCount} 个章节将被删除`);
    const msg = parts.length
      ? `科目「${subject.name}」下有 ${parts.join('，')}（题目本身不会被删除）。确认删除该科目吗？`
      : `确认删除科目「${subject.name}」吗？`;
    const ok = await confirmDialog(msg, { title: '删除科目', okText: '删除', danger: true });
    if (!ok) return;
    const allQ = await db.questions.list();
    for (const q of allQ) {
      if (q.subjectId === subject.id && (q.chapterId || q.subjectId)) {
        await db.questions.update(q.id, { subjectId: '', chapterId: '' });
      }
    }
    await db.subjects.remove(subject.id);
    this.expanded.delete(subject.id);
    emit('subjects-changed'); emit('chapters-changed');
    toast('已删除');
    await this.render();
  },
};
