// js/app.js — 入口与 hash 路由
import { home } from './views/home.js?v=21';
import { subjectsView } from './views/subjects.js?v=21';
import { importView } from './views/import.js?v=21';
import { bankView } from './views/bank.js?v=21';
import { practiceView } from './views/practice.js?v=21';
import { wrongView } from './views/wrong.js?v=21';
import { examView } from './views/exam.js?v=21';
import { setSubjectCache, setChapterCache } from './store.js?v=21';
import { db } from './db.js?v=21';
import { initCloudSync } from './cloudSync.js?v=21';

const routes = {
  '/': home,
  '/subjects': subjectsView,
  '/import': importView,
  '/bank': bankView,
  '/practice': practiceView,
  '/wrong': wrongView,
  '/exam': examView,
};

const app = document.getElementById('app');
let currentView = null;

async function refreshSubjectCache() {
  try {
    const [subjects, chapters] = await Promise.all([db.subjects.list(), db.chapters.list()]);
    setSubjectCache(subjects);
    setChapterCache(chapters);
  } catch (e) { /* ignore */ }
}

async function render() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const path = hash.split('?')[0];
  const view = routes[path] || home;

  // 卸载旧视图
  if (currentView && typeof currentView.unmount === 'function') {
    try { currentView.unmount(); } catch (e) { console.error(e); }
  }
  currentView = null;
  app.innerHTML = '';

  // 高亮导航
  document.querySelectorAll('.nav a').forEach(a => {
    a.classList.toggle('active', a.dataset.route === path);
  });

  await refreshSubjectCache();

  try {
    const v = await view.mount(app, { path, hash });
    currentView = v || view;
    window.__currentView = currentView;
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="card pad"><div class="empty"><div class="big">⚠️</div><div>页面加载出错：${e.message || e}</div></div></div>`;
  }
  window.scrollTo(0, 0);
}

async function bootstrap() {
  try { await initCloudSync(); } catch (e) { console.error('云服务初始化失败', e); }
  await render();
}

window.addEventListener('hashchange', render);
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}

// 全局错误兜底，避免白屏
window.addEventListener('error', (e) => { console.error('全局错误', e.error || e.message); });
