// js/views/import.js —— 文本导入：粘贴 → 解析预览 → 编辑 → 确认入库
import { el, toast, TYPE_LABEL, openModal } from '../ui.js?v=20';
import { db } from '../db.js?v=20';
import { parseQuestions } from '../parser.js?v=20';
import { openQuestionEditor } from '../questionEditor.js?v=20';
import { emit, getSubjectCache, getChapterCache, setSubjectCache, setChapterCache, chapterName, requestBankReset } from '../store.js?v=20';
import { recognizeImage, readClipboardImage } from '../ocr.js?v=20';
import { extractPdfText } from '../pdfImport.js?v=20';

const state = { parsed: [], subjectId: '', chapterId: '', text: '' };

export const importView = {
  async mount(container) {
    this.container = container;
    await this.render();
    return this;
  },

  async render() {
    const c = this.container;
    c.innerHTML = '';
    const subjects = getSubjectCache();
    const chapters = getChapterCache();
    if (state.subjectId && !subjects.some(s => s.id === state.subjectId)) { state.subjectId = ''; state.chapterId = ''; }

    // 章节下拉随科目联动
    const chapterSelect = el('select', { id: 'import-chapter', class: 'select', style: 'max-width:200px' });
    const refreshChapters = () => {
      chapterSelect.innerHTML = '';
      chapterSelect.appendChild(el('option', { value: '' }, '章节：未分章节'));
      const available = chapters.filter(c => c.subjectId === state.subjectId);
      for (const c of available) {
        chapterSelect.appendChild(el('option', { value: c.id, selected: state.chapterId === c.id }, `章节：${c.name}`));
      }
      chapterSelect.appendChild(el('option', { value: '__new__' }, '＋ 新建章节'));
      if (state.chapterId && !available.some(c => c.id === state.chapterId)) state.chapterId = '';
      chapterSelect.value = state.chapterId;
    };
    refreshChapters();
    chapterSelect.addEventListener('change', (e) => {
      if (e.target.value === '__new__') { this.createChapter(); return; }
      state.chapterId = e.target.value;
      state.parsed.forEach(q => { q.chapterId = state.chapterId; });
    });

    const textArea = el('textarea', {
      id: 'import-text', class: 'textarea', style: 'min-height:180px',
      placeholder: '在此粘贴题目文本，例如：\n1. 下列哪个是...？\nA. 选项一\nB. 选项二\n答案：B\n解析：...\n（也可上传 PDF 或题目截图，自动识别并填入这里）',
      onInput: (e) => { state.text = e.target.value; },
      onPaste: (e) => this.handlePaste(e),
    });
    textArea.value = state.text || '';

    c.appendChild(el('div', {}, [
      el('h1', { class: 'page-title' }, '导入题库'),
      el('p', { class: 'page-sub' }, '粘贴文本或上传 PDF（支持文字版与扫描件），自动识别单选/多选/判断/填空/简答，预览编辑后批量入库'),

      // 文本输入区
      el('div', { class: 'card pad', style: 'margin-bottom:16px' }, [
        el('div', { class: 'row wrap', style: 'margin-bottom:10px;gap:8px' }, [
          el('button', { class: 'btn', onClick: () => this.readClipboard() }, '📋 一键读取剪贴板'),
          el('button', { class: 'btn btn-primary', onClick: () => this.doParse() }, '🔍 解析并预览'),
          el('button', { class: 'btn', onClick: () => this.uploadPdf() }, '📄 上传 PDF'),
          el('button', { class: 'btn', onClick: () => this.uploadImage() }, '🖼 上传图片识别'),
          el('button', { class: 'btn', onClick: () => this.pasteImage() }, '📷 粘贴截图识别'),
          el('button', { class: 'btn', onClick: () => this.createSubject() }, '🗂 新建科目'),
          el('select', { id: 'import-subject', class: 'select', style: 'max-width:200px', onChange: (e) => {
            if (e.target.value === '__new__') { this.createSubject(); return; }
            state.subjectId = e.target.value; state.chapterId = '';
            state.parsed.forEach(q => { q.subjectId = state.subjectId; q.chapterId = ''; });
            refreshChapters();
          } }, [
            el('option', { value: '', selected: !state.subjectId }, '导入到：未分类'),
            ...subjects.map(s => el('option', { value: s.id, selected: state.subjectId === s.id }, `导入到：${s.name}`)),
            el('option', { value: '__new__' }, '＋ 新建科目分类'),
          ]),
          chapterSelect,
          el('span', { class: 'muted', style: 'font-size:12px' }, '（可逐题调整科目/章节）'),
        ]),
        el('div', { id: 'ocr-status', class: 'muted', style: 'font-size:12px;margin-bottom:8px;display:none' }, ''),
        textArea,
      ]),

      // 预览区
      state.parsed.length === 0
        ? el('div', { class: 'card pad' }, el('div', { class: 'empty' }, [
            el('div', { class: 'big' }, '📥'),
            el('div', {}, '粘贴文本后点击「解析并预览」，识别结果将显示在这里'),
          ]))
        : this.buildPreview(),
    ]));
  },

  buildPreview() {
    const wrap = el('div', { class: 'card' });
    const head = el('div', { class: 'row wrap', style: 'padding:14px 16px;border-bottom:1px solid var(--border);gap:8px' }, [
      el('div', { style: 'font-weight:600' }, `识别到 ${state.parsed.length} 道题`),
      state.parsed.some(q => q.uncertain)
        ? el('span', { class: 'tag tag-warn' }, `${state.parsed.filter(q => q.uncertain).length} 题需确认题型/答案`)
        : el('span', { class: 'tag tag-green' }, '全部识别完成'),
      el('span', { class: 'muted', style: 'font-size:12px' }, '导入不查重，允许重复题目入库'),
      el('div', { class: 'right row', style: 'gap:8px' }, [
        el('button', { class: 'btn btn-sm btn-ghost', onClick: () => { state.parsed = []; this.render(); } }, '清空'),
        el('button', { class: 'btn btn-sm btn-primary', onClick: () => this.confirmImport() }, `确认导入 ${state.parsed.length} 题`),
      ]),
    ]);
    wrap.appendChild(head);

    const list = el('div', { class: 'list' });
    state.parsed.forEach((q, idx) => {
      list.appendChild(el('div', { class: 'list-item' }, [
        el('div', { style: 'flex:1;min-width:0' }, [
          el('div', { class: 'row', style: 'gap:8px;margin-bottom:4px;flex-wrap:wrap' }, [
            el('span', { class: 'muted', style: 'font-size:12px' }, `#${idx + 1}`),
            typeBadge(q),
            chapterTag(q),
            q.uncertain ? el('span', { class: 'tag tag-warn' }, '待确认') : null,
          ]),
          el('div', { style: 'font-weight:600;word-break:break-all' }, truncate(q.stem, 80)),
          el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px' },
            `答案：${q.answer || '（未设置）'}${q.analysis ? '  ·  解析：' + truncate(q.analysis, 40) : ''}`),
        ]),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn btn-sm', onClick: () => this.editItem(idx) }, '编辑'),
          el('button', { class: 'btn btn-sm btn-danger', onClick: () => { state.parsed.splice(idx, 1); this.render(); } }, '删除'),
        ]),
      ]));
    });
    wrap.appendChild(list);
    return wrap;
  },

  async readClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      state.text = text;
      const ta = document.getElementById('import-text');
      if (ta) ta.value = text;
      toast('已读取剪贴板');
      if (text.trim()) this.doParse();
    } catch (e) {
      toast('读取剪贴板失败，请手动粘贴（浏览器需授权）', 'error');
    }
  },

  // ---------- PDF 导入 ----------
  uploadPdf() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.onchange = () => { const f = input.files[0]; if (f) this.readPdf(f); };
    input.click();
  },

  async readPdf(file) {
    const status = document.getElementById('ocr-status');
    const show = (msg) => {
      if (!status) return;
      status.style.display = 'block';
      status.textContent = msg;
    };
    try {
      show('正在加载 PDF 引擎…');
      const { text, pages, usedOcr } = await extractPdfText(file, { onProgress: (msg) => show(msg) });
      if (!text.trim()) {
        show('PDF 中没有识别到文字');
        toast('PDF 中没有识别到文字', 'error');
        return;
      }
      state.text = (state.text ? state.text + '\n' : '') + text;
      const ta = document.getElementById('import-text');
      if (ta) ta.value = state.text;
      show(`PDF 读取完成：${pages} 页，${usedOcr ? '扫描件 OCR' : '文本提取'} ${text.length} 个字符`);
      toast('PDF 读取完成，已填入文本框', 'success');
      this.doParse();
    } catch (e) {
      if (status) status.style.display = 'none';
      toast('PDF 导入失败：' + (e.message || e), 'error');
    }
  },

  // ---------- 图片 OCR ----------
  uploadImage() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => { const f = input.files[0]; if (f) this.runOCR(f); };
    input.click();
  },

  async pasteImage() {
    try {
      const blob = await readClipboardImage();
      this.runOCR(blob);
    } catch (e) {
      toast('读取剪贴板图片失败：' + (e.message || e), 'error');
    }
  },

  handlePaste(e) {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) { e.preventDefault(); this.runOCR(f); return; }
      }
    }
  },

  async runOCR(file) {
    const status = document.getElementById('ocr-status');
    try {
      if (status) { status.style.display = 'block'; status.textContent = '正在加载 OCR 引擎…'; }
      const text = await recognizeImage(file, {
        lang: 'chi_sim+eng',
        onProgress: (s, p) => { if (status) status.textContent = `OCR 识别中：${s} ${Math.round(p * 100)}%`; },
      });
      state.text = (state.text ? state.text + '\n' : '') + (text || '');
      const ta = document.getElementById('import-text');
      if (ta) ta.value = state.text;
      if (status) status.textContent = text ? `OCR 完成，识别到 ${text.length} 个字符` : 'OCR 完成，但未识别到文字';
      toast(text ? 'OCR 识别完成，已填入文本框' : '未识别到文字', text ? '' : 'error');
      if (text && text.trim()) this.doParse();
    } catch (e) {
      if (status) status.style.display = 'none';
      toast('OCR 失败：' + (e.message || e), 'error');
    }
  },

  async doParse() {
    const ta = document.getElementById('import-text');
    if (ta) state.text = ta.value;
    const text = state.text || '';
    if (!text.trim()) { toast('请先粘贴题目文本或上传 PDF', 'error'); return; }
    const parsed = parseQuestions(text);
    if (parsed.length === 0) {
      toast('未识别到题目，请检查文本格式（题号 + 题干 + 选项 + 答案）', 'error');
      state.parsed = [];
      this.render();
      return;
    }
    // 默认科目/章节应用到所有题（批量导入不查重，允许重复题目入库）
    state.parsed = parsed.map(q => ({ ...q, subjectId: state.subjectId, chapterId: state.chapterId }));
    toast(`识别到 ${parsed.length} 道题`, 'success');
    this.render();
  },

  async createSubject() {
    const input = el('input', { class: 'input', placeholder: '如：马克思主义基本原理（马原）' });
    const body = el('div', { class: 'stack' }, [
      el('label', { class: 'muted' }, '科目名称（分类）'), input,
    ]);
    const { close } = openModal(body, { title: '新建科目分类' });
    setTimeout(() => input.focus(), 50);
    const save = async () => {
      const name = input.value.trim();
      if (!name) { toast('请输入科目名称', 'error'); return; }
      const dup = getSubjectCache().find(s => s.name === name);
      if (dup) {
        state.subjectId = dup.id; state.chapterId = '';
        close(); toast('科目已存在，已为你选中'); this.render();
        return;
      }
      const rec = await db.subjects.add({ name });
      setSubjectCache(await db.subjects.list());
      state.subjectId = rec.id; state.chapterId = '';
      close(); emit('subjects-changed'); toast('科目已创建并选中');
      // 应用到已解析题目
      state.parsed.forEach(q => { q.subjectId = rec.id; q.chapterId = ''; });
      this.render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    body.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:8px' }, [
      el('button', { class: 'btn', onClick: () => { close(); this.render(); } }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, '创建'),
    ]));
  },

  async createChapter() {
    if (!state.subjectId) { toast('请先选择科目，再新建章节', 'error'); this.render(); return; }
    const input = el('input', { class: 'input', placeholder: '如：第一章 物质世界与实践' });
    const body = el('div', { class: 'stack' }, [
      el('label', { class: 'muted' }, '所属科目'),
      el('div', { style: 'font-weight:600' }, getSubjectCache().find(s => s.id === state.subjectId)?.name || ''),
      el('label', { class: 'muted' }, '章节名称'), input,
    ]);
    const { close } = openModal(body, { title: '新建章节' });
    setTimeout(() => input.focus(), 50);
    const save = async () => {
      const name = input.value.trim();
      if (!name) { toast('请输入章节名称', 'error'); return; }
      const rec = await db.chapters.add({ subjectId: state.subjectId, name });
      setChapterCache(await db.chapters.list());
      state.chapterId = rec.id;
      close(); emit('chapters-changed'); toast('章节已创建');
      // 应用到已解析题目
      state.parsed.forEach(q => { q.chapterId = rec.id; });
      this.render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    body.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:8px' }, [
      el('button', { class: 'btn', onClick: () => { close(); this.render(); } }, '取消'),
      el('button', { class: 'btn btn-primary', onClick: save }, '创建'),
    ]));
  },

  async editItem(idx) {
    const subjects = getSubjectCache();
    const chapters = getChapterCache();
    openQuestionEditor(state.parsed[idx], {
      subjects, chapters,
      title: `编辑第 ${idx + 1} 题`,
      // 批量导入流程不查重，编辑预览题时也不拦截重复
      onSave: async (edited) => {
        state.parsed[idx] = edited;
        toast('已更新'); this.render();
      },
    });
  },

  async confirmImport() {
    if (state.parsed.length === 0) { toast('没有可导入的题目', 'error'); return; }
    const list = state.parsed.map(q => ({
      type: q.type, stem: q.stem, options: q.options || [],
      answer: q.answer, analysis: q.analysis || '', subjectId: q.subjectId || '', chapterId: q.chapterId || '',
    }));
    try {
      // 批量导入不查重：全部题目直接入库，包括与题库已有的重复题
      await db.questions.bulkAdd(list);
      toast(`成功导入 ${list.length} 道题`, 'success');
      // 让题库页在下次挂载时重置排序/筛选，确保按本次识别顺序展示
      requestBankReset();
      emit('questions-changed');
      state.parsed = [];
      state.text = '';
      // 跳转到题库管理查看
      location.hash = '#/bank';
    } catch (e) {
      toast('导入失败：' + (e.message || e), 'error');
    }
  },
};

function truncate(s, n) { const t = String(s || ''); return t.length > n ? t.slice(0, n) + '…' : t; }
function typeBadge(q) {
  const map = { single: 'tag-blue', multiple: 'tag-blue', judge: 'tag', fill: 'tag-warn', short: 'tag-warn' };
  return el('span', { class: 'tag ' + (map[q.type] || 'tag') }, TYPE_LABEL[q.type] || q.type);
}
function chapterTag(q) {
  const name = chapterName(q.chapterId);
  return name ? el('span', { class: 'tag tag-purple' }, truncate(name, 16)) : null;
}
