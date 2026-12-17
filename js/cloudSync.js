// js/cloudSync.js — WorkBuddy 云服务：免登录题库自动同步（所有设备共享同一份云端题库）
import { publicConfig } from './cloudConfig.js?v=21';
import { db } from './db.js?v=21';
import { subscribe, emit, setSubjectCache, setChapterCache } from './store.js?v=21';
import { el, toast } from './ui.js?v=21';

const SHARED_OWNER = 'shared';
const DEVICE_KEY = 'qb-sync-device-id';
const UPDATED_KEY = 'qb-sync-local-updated-at';
const CHANGED_EVENTS = new Set([
  'data-changed', 'questions-changed', 'subjects-changed', 'chapters-changed', 'wrong-changed',
]);

// 云服务只信任绑定的域名与本机地址；其它域名（如 GitHub Pages）跨域请求会被浏览器拒绝，
// 因此在这些域名下直接禁用同步，避免刷屏报 Failed to fetch。
const ALLOWED_HOSTS = new Set([
  'question-bank-practice-55743.app.workbuddy.host',
  '127.0.0.1',
  'localhost',
]);
const hostAllowed = ALLOWED_HOSTS.has(window.location.hostname);
const unavailableText = hostAllowed
  ? '云服务未加载，当前仅本地保存'
  : '此地址不支持云同步，请用主链接打开';

const cloud = hostAllowed && window.WorkBuddyCloud && typeof window.WorkBuddyCloud.createWorkBuddyCloud === 'function'
  ? window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: publicConfig.endpoint,
      publishableKey: publicConfig.publishableKey,
    })
  : null;

let applyingRemote = false;
let pushing = false;
let pushTimer = null;
let bar = null;
let statusEl = null;
let actionsEl = null;

function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function localUpdatedAt() {
  return Number(localStorage.getItem(UPDATED_KEY) || 0);
}

function setLocalUpdatedAt(ts, schedule = false) {
  localStorage.setItem(UPDATED_KEY, String(Number(ts) || 0));
  if (schedule) schedulePush();
}

function markLocalChanged() {
  setLocalUpdatedAt(Date.now(), true);
}

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function setStatus(text, warn = false) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.style.color = warn ? 'var(--danger, #d33)' : 'var(--muted, #666)';
}

function createBar() {
  if (bar) return;
  const header = document.querySelector('.topbar') || document.body;
  statusEl = el('span', { class: 'muted', style: 'font-size:12px;margin-right:8px' }, '云同步连接中…');
  actionsEl = el('span', { class: 'row', style: 'gap:6px' });
  bar = el('div', {
    id: 'cloud-sync-bar',
    style: 'margin-left:auto;display:flex;align-items:center;gap:6px;flex-shrink:0',
  }, [statusEl, actionsEl]);
  header.appendChild(bar);
  renderBar();
}

function renderBar() {
  if (!actionsEl) return;
  actionsEl.innerHTML = '';
  if (!cloud) {
    setStatus(unavailableText, true);
    return;
  }
  setStatus(statusEl.textContent && statusEl.textContent !== '云同步连接中…' ? statusEl.textContent : '云同步已开启');
  actionsEl.appendChild(el('button', {
    class: 'btn btn-sm',
    onClick: () => { syncNow().catch(() => {}); },
  }, '立即同步'));
}

async function buildSnapshot() {
  const data = await db.exportAll();
  const ts = localUpdatedAt() || Date.now();
  return {
    ...data,
    syncMeta: { deviceId: deviceId(), clientUpdatedAt: ts },
  };
}

async function pushToCloud() {
  if (!cloud || pushing) return;
  pushing = true;
  setStatus('同步中…');
  try {
    const payload = await buildSnapshot();
    const ts = payload.syncMeta.clientUpdatedAt;
    const { data, error } = await cloud.database
      .from('question_bank_sync')
      .upsert({
        owner_id: SHARED_OWNER,
        payload,
        device_id: deviceId(),
        local_updated_at: ts,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'owner_id' })
      .select();
    if (error) throw error;
    if (!Array.isArray(data) || data.length === 0) throw new Error('云端写入被拒绝');
    setLocalUpdatedAt(ts);
    setStatus(`已同步 ${fmtTime(ts)}`);
  } catch (e) {
    setStatus(`同步失败：${e.message || e}`, true);
  } finally {
    pushing = false;
  }
}

function schedulePush() {
  if (!cloud) return;
  clearTimeout(pushTimer);
  setStatus('有改动，准备同步…');
  pushTimer = setTimeout(() => { pushToCloud().catch(() => {}); }, 1200);
}

async function applyRemote(payload, ts) {
  if (!payload || !Array.isArray(payload.questions)) throw new Error('云端题库数据不完整');
  applyingRemote = true;
  try {
    await db.importAll(payload, { mode: 'replace' });
    const [subjects, chapters] = await Promise.all([db.subjects.list(), db.chapters.list()]);
    setSubjectCache(subjects);
    setChapterCache(chapters);
    setLocalUpdatedAt(ts);
    emit('data-changed');
  } finally {
    applyingRemote = false;
  }
}

async function syncNow() {
  if (!cloud) { setStatus('云服务未加载，当前仅本地保存', true); return; }
  setStatus('检查云端…');
  try {
    const { data: row, error } = await cloud.database
      .from('question_bank_sync')
      .select('payload, device_id, local_updated_at')
      .eq('owner_id', SHARED_OWNER)
      .maybeSingle();
    if (error) throw error;

    if (!row) {
      await pushToCloud();
      return;
    }

    const remoteTs = Number(row.local_updated_at || 0);
    const localTs = localUpdatedAt();

    if (remoteTs > localTs && row.device_id !== deviceId()) {
      await applyRemote(row.payload, remoteTs);
      setStatus(`已从云端同步 ${fmtTime(remoteTs)}`);
      toast('已从云端同步最新题库', 'success');
    } else if (localTs > remoteTs || !localTs) {
      await pushToCloud();
    } else {
      setStatus('题库已是最新');
    }
  } catch (e) {
    setStatus(`同步失败：${e.message || e}`, true);
  }
}

export async function initCloudSync() {
  createBar();

  subscribe((event) => {
    if (applyingRemote) return;
    if (CHANGED_EVENTS.has(event)) markLocalChanged();
  });

  if (!cloud) {
    setStatus(unavailableText, true);
    return;
  }

  renderBar();
  await syncNow();
}

export default initCloudSync;
