// js/pdfImport.js —— PDF 题目文本提取
// 文字型 PDF：直接按 PDF 文本层还原行；扫描件 PDF：逐页渲染后用已有 OCR 识别。
import { recognizeImage } from './ocr.js?v=20';

const ENGINE_JS = 'vendor/pdfjs/pdf.min.js?v=20';
const WORKER_JS = 'vendor/pdfjs/pdf.worker.min.js?v=20';
let loadPromise = null;

function configure(pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_JS;
}

export function loadPdfJs() {
  if (window.pdfjsLib) {
    configure(window.pdfjsLib);
    return Promise.resolve(window.pdfjsLib);
  }
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = ENGINE_JS;
    script.async = true;
    script.onload = () => {
      if (!window.pdfjsLib) {
        loadPromise = null;
        reject(new Error('PDF 引擎加载失败'));
        return;
      }
      configure(window.pdfjsLib);
      resolve(window.pdfjsLib);
    };
    script.onerror = () => {
      loadPromise = null;
      reject(new Error('PDF 引擎加载失败，请检查 vendor/pdfjs 目录'));
    };
    document.head.appendChild(script);
  });
  return loadPromise;
}

// 把同一视觉行的文本片段合并；同行有多个选项时拆成独立行，便于现有解析器识别
function splitInlineOptions(lines) {
  const out = [];
  for (const raw of lines) {
    const line = String(raw || '').trim();
    if (!line) continue;
    const markers = line.match(/[A-Z]\s*[.、)）]/g) || [];
    if (markers.length >= 2) {
      const parts = line.split(/(?=\s+[A-Z]\s*[.、)）]\s)/).map(s => s.trim()).filter(Boolean);
      out.push(...parts);
    } else {
      out.push(line);
    }
  }
  return out;
}

function linesFromTextContent(items) {
  // 空字符串项可能是 PDF 的换行标记（hasEOL），不能过滤掉
  const list = (items || []).filter(it => String(it.str ?? '').length > 0 || it.hasEOL);
  if (!list.length) return [];

  // 优先使用 PDF 自带换行标记
  if (list.some(it => it.hasEOL)) {
    const lines = [];
    let current = '';
    for (const it of list) {
      current += String(it.str ?? '');
      if (it.hasEOL) { lines.push(current.trim()); current = ''; }
    }
    if (current.trim()) lines.push(current.trim());
    return splitInlineOptions(lines);
  }

  // 没有换行标记时按基线 y 坐标分组，再按 x 坐标排序
  const rows = [];
  for (const it of list) {
    const x = Number(it.transform?.[4]) || 0;
    const y = Number(it.transform?.[5]) || 0;
    let row = rows.find(r => Math.abs(r.y - y) <= 2.5);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push({ x, width: Number(it.width) || 0, text: String(it.str ?? '') });
  }
  rows.sort((a, b) => b.y - a.y);
  const lines = rows.map(row => {
    row.parts.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = null;
    for (const part of row.parts) {
      const gap = prevEnd == null ? 0 : part.x - prevEnd;
      line += (gap > 2 ? ' ' : '') + part.text;
      prevEnd = part.x + part.width;
    }
    return line.trim();
  });
  return splitInlineOptions(lines);
}

async function pageToBlob(page, scale = 2) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas，无法识别扫描 PDF');
  await page.render({ canvasContext: ctx, viewport }).promise;
  return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

/**
 * 提取 PDF 文本。
 * @param {File|Blob} file PDF 文件
 * @param {(message:string, ratio:number)=>void} onProgress 进度回调
 * @returns {Promise<{text:string, pages:number, usedOcr:boolean}>}
 */
export async function extractPdfText(file, { onProgress } = {}) {
  const pdfjsLib = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  let pdf;
  try {
    pdf = await pdfjsLib.getDocument({ data }).promise;
  } catch (e) {
    throw new Error('PDF 打开失败：' + (e.message || e));
  }

  try {
    const chunks = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      chunks.push(linesFromTextContent(content.items).join('\n'));
      onProgress?.(`正在提取文本 ${p}/${pdf.numPages} 页`, p / pdf.numPages * 0.6);
    }
    let text = chunks.join('\n\n').trim();

    // 没有可用文本层：按扫描件处理，逐页 OCR
    if (text.replace(/\s/g, '').length < 20) {
      const ocrParts = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const blob = await pageToBlob(page);
        if (!blob) continue;
        const part = await recognizeImage(blob, {
          onProgress: (status, progress) => {
            const ratio = 0.6 + (p - 1 + (progress || 0)) / pdf.numPages * 0.4;
            onProgress?.(`扫描页 OCR ${p}/${pdf.numPages}：${status}`, ratio);
          },
        });
        ocrParts.push(part || '');
      }
      text = ocrParts.join('\n\n').trim();
      return { text, pages: pdf.numPages, usedOcr: true };
    }
    return { text, pages: pdf.numPages, usedOcr: false };
  } finally {
    try { await pdf.destroy(); } catch (e) { /* ignore */ }
  }
}
