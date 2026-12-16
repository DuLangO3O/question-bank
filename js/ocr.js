// js/ocr.js —— 图片 OCR 识别（Tesseract.js，浏览器端本地推理）
// 懒加载：仅在用户触发图片识别时才从 CDN 加载引擎，不影响核心功能的离线可用性。
// 引擎与语言包首次加载后会被 Tesseract.js 缓存，后续断网也可识别（TR-6.3）。

const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let loadPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TESSERACT_CDN;
    s.async = true;
    s.onload = () => { if (window.Tesseract) resolve(window.Tesseract); else reject(new Error('Tesseract.js 加载失败')); };
    s.onerror = () => { loadPromise = null; reject(new Error('Tesseract.js 加载失败，请检查网络')); };
    document.head.appendChild(s);
  });
  return loadPromise;
}

/**
 * 识别图片文字
 * @param {File|Blob|string} image 图片文件/Blob 或图片 URL/dataURL
 * @param {object} opts
 * @param {string} opts.lang 语言，默认 'chi_sim+eng'（中文简体+英文）
 * @param {(status:string, progress:number)=>void} opts.onProgress 进度回调
 * @returns {Promise<string>} 识别出的文本
 */
export async function recognizeImage(image, { lang = 'chi_sim+eng', onProgress } = {}) {
  const Tesseract = await loadTesseract();
  const worker = await Tesseract.createWorker(lang, 1, {
    logger: (m) => {
      if (onProgress && m && typeof m.status === 'string') {
        onProgress(m.status, typeof m.progress === 'number' ? m.progress : 0);
      }
    },
  });
  try {
    const { data } = await worker.recognize(image);
    return (data && data.text) ? data.text : '';
  } finally {
    try { await worker.terminate(); } catch (e) { /* ignore */ }
  }
}

/** 从剪贴板读取第一张图片（浏览器需授权 clipboard-read） */
export async function readClipboardImage() {
  if (!navigator.clipboard || !navigator.clipboard.read) {
    throw new Error('当前浏览器不支持读取剪贴板图片，请改用「上传图片」');
  }
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const imgType = item.types.find(t => t.startsWith('image/'));
    if (imgType) return await item.getType(imgType);
  }
  throw new Error('剪贴板中没有图片');
}
