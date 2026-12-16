// js/cloudSync.js — WorkBuddy 云服务：手机号验证码登录 + 题库整包自动同步
import { publicConfig } from './cloudConfig.js?v=16';
import { db } from './db.js?v=15';
import { subscribe, emit, setSubjectCache, setChapterCache } from './store.js?v=15';
import { el, openModal, toast } from './ui.js?v=15';

const DEVICE_KEY = 'qb-sync-device-id';
const UPDATED_KEY = 'qb-sync-local-updated-at';
const CHANGED_EVENTS = new Set([
  'data-changed', 'questions-changed', 'subjects-changed', 'chapters-changed', 'wrong-changed',
]);

const cloud = window.WorkBuddyCloud && typeof window.WorkBuddyCloud.createWorkBuddyCloud === 'function'
  ? window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: publicConfig.endpoint,
      oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
      publishableKey: publicConfig.publishableKey,
    })
  : null;

let session = null;
let applyingRemote = false;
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
  statusEl = el('span', { class: 'muted', style: 'font-size:12px;margin-right:8px' }, '未登录（仅本地）');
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
    setStatus('云服务未加载，当前仅本地保存', true);
    return;
  }
  if (session) {
    const name = session.user && (session.user.phone || session.user.name) || '已登录';
    setStatus(`已登录：${name}`);
    actionsEl.appendChild(el('button', {
      class: 'btn btn-sm',
      onClick: () => { pullFromCloud().catch(e => setStatus(`同步失败：${e.message || e}`, true)); },
    }, '立即同步'));
    actionsEl.appendChild(el('button', {
      class: 'btn btn-sm btn-ghost',
      onClick: async () => {
        const { error } = await cloud.auth.signOut();
        if (error) { toast(error.message || '退出失败', 'error'); return; }
        session = null;
        renderBar();
        toast('已退出登录', 'success');
      },
    }, '退出'));
  } else {
    setStatus('未登录（仅本地保存）');
    actionsEl.appendChild(el('button', {
      class: 'btn btn-sm btn-primary',
      onClick: () => openLogin(),
    }, '登录同步'));
  }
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
  if (!cloud || !session) return;
  setStatus('同步中…');
  try {
    const payload = await buildSnapshot();
    const ts = payload.syncMeta.clientUpdatedAt;
    const { data: existing, error: selErr } = await cloud.database
      .from('question_bank_sync')
      .select('owner_id')
      .maybeSingle();
    if (selErr) throw selErr;

    if (existing) {
      const { data, error } = await cloud.database
        .from('question_bank_sync')
        .update({ payload, device_id: deviceId(), local_updated_at: ts, updated_at: new Date().toISOString() })
        .eq('owner_id', existing.owner_id)
        .select();
      if (error) throw error;
      if (!Array.isArray(data) || data.length === 0) throw new Error('没有权限更新云端题库');
    } else {
      const { data, error } = await cloud.database
        .from('question_bank_sync')
        .insert({ payload, device_id: deviceId(), local_updated_at: ts })
        .select();
      if (error) throw error;
      if (!Array.isArray(data) || data.length === 0) throw new Error('云端写入被拒绝');
    }
    setStatus(`已同步 ${fmtTime(ts)}`);
  } catch (e) {
    setStatus(`同步失败：${e.message || e}`, true);
  }
}

function schedulePush() {
  if (!cloud || !session) return;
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

async function pullFromCloud() {
  if (!cloud || !session) { openLogin(); return; }
  setStatus('检查云端…');
  try {
    const { data: row, error } = await cloud.database
      .from('question_bank_sync')
      .select('payload, device_id, local_updated_at')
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
      setStatus(`已从云端恢复 ${fmtTime(remoteTs)}`);
      toast('已从云端恢复最新题库', 'success');
    } else if (localTs > remoteTs || !localTs) {
      await pushToCloud();
    } else {
      setStatus('题库已是最新');
    }
  } catch (e) {
    setStatus(`同步失败：${e.message || e}`, true);
  }
}

function openLogin() {
  if (!cloud) { toast('云服务未加载，无法登录', 'error'); return; }

  let pending = null;
  let countdown = 0;
  let countdownTimer = null;
  let m = null;

  const phoneInput = el('input', {
    class: 'input', type: 'tel', maxlength: '11', placeholder: '11 位手机号', autocomplete: 'tel',
  });
  const codeInput = el('input', {
    class: 'input', type: 'text', inputmode: 'numeric', maxlength: '6', placeholder: '短信验证码',
  });
  const errEl = el('div', { class: 'muted', style: 'min-height:20px;color:var(--danger,#d33);font-size:13px' });
  const sendBtn = el('button', { class: 'btn btn-sm', type: 'button' }, '获取验证码');
  const submitBtn = el('button', { class: 'btn btn-primary', type: 'button' }, '登录并开始同步');

  function setErr(msg) { errEl.textContent = msg || ''; }
  function startCountdown(sec) {
    countdown = sec;
    clearInterval(countdownTimer);
    sendBtn.disabled = true;
    const tick = () => {
      if (countdown <= 0) {
        clearInterval(countdownTimer);
        sendBtn.disabled = false;
        sendBtn.textContent = '重新获取验证码';
        return;
      }
      sendBtn.textContent = `${countdown}s 后重发`;
      countdown -= 1;
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  sendBtn.addEventListener('click', async () => {
    const phone = phoneInput.value.trim();
    if (!/^1\d{10}$/.test(phone)) { setErr('请输入正确的 11 位手机号'); return; }
    setErr('');
    sendBtn.disabled = true;
    sendBtn.textContent = '发送中…';
    try {
      const sent = await cloud.auth.sendOtp({ phone });
      if (sent.error) throw sent.error;
      pending = {
        phone,
        verificationId: sent.data.verificationId,
        isExistingUser: sent.data.isExistingUser,
      };
      toast('验证码已发送', 'success');
      startCountdown(60);
      codeInput.focus();
    } catch (e) {
      setErr(e.message || '验证码发送失败');
      sendBtn.disabled = false;
      sendBtn.textContent = '获取验证码';
    }
  });

  submitBtn.addEventListener('click', async () => {
    const phone = phoneInput.value.trim();
    const code = codeInput.value.trim();
    if (!pending || pending.phone !== phone) { setErr('请先获取当前手机号的验证码'); return; }
    if (!code) { setErr('请输入验证码'); return; }
    setErr('');
    submitBtn.disabled = true;
    submitBtn.textContent = '登录中…';
    try {
      const done = await cloud.auth.verifyOtp({
        phone: pending.phone,
        verificationId: pending.verificationId,
        isExistingUser: pending.isExistingUser,
        token: code,
      });
      if (done.error) throw done.error;
      pending = null;
      clearInterval(countdownTimer);
      if (m) m.close();
      const result = await cloud.auth.getSession();
      session = result.data || null;
      renderBar();
      await pullFromCloud();
      toast('登录成功，已开始自动同步', 'success');
    } catch (e) {
      setErr(e.message || '登录失败，请检查验证码');
      submitBtn.disabled = false;
      submitBtn.textContent = '登录并开始同步';
    }
  });

  const content = el('div', {}, [
    el('div', { class: 'muted', style: 'line-height:1.8;margin-bottom:12px' },
      '登录后，手机和电脑会使用同一个账号自动同步题库。首次登录会按“更新时间较新的设备”作为准。'),
    el('div', { class: 'field' }, [
      el('span', { class: 'lbl' }, '手机号'),
      phoneInput,
    ]),
    el('div', { class: 'row', style: 'gap:8px;margin-top:10px;align-items:center' }, [
      codeInput, sendBtn,
    ]),
    errEl,
    el('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:14px' }, [
      el('button', { class: 'btn', type: 'button', onClick: () => m && m.close() }, '取消'),
      submitBtn,
    ]),
  ]);

  m = openModal(content, { title: '登录以自动同步', width: 460 });
}

export async function initCloudSync() {
  createBar();

  subscribe((event) => {
    if (applyingRemote) return;
    if (CHANGED_EVENTS.has(event)) markLocalChanged();
  });

  if (!cloud) {
    setStatus('云服务未加载，当前仅本地保存', true);
    return;
  }

  cloud.auth.onAuthStateChange((event, nextSession) => {
    session = nextSession || null;
    renderBar();
    if (session && event === 'SIGNED_IN') {
      pullFromCloud().catch(() => {});
    }
  });

  try {
    const result = await cloud.auth.getSession();
    if (!result.error && result.data) {
      session = result.data;
      renderBar();
      await pullFromCloud();
    } else {
      renderBar();
    }
  } catch (e) {
    renderBar();
    setStatus('云服务暂时不可用，当前仅本地保存', true);
  }
}

export default initCloudSync;
