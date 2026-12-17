'use strict';

/* ================= Утилиты ================= */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const nowMs = () => Date.now();
function fmtSize(n) {
  if (n < 1024) return n + ' Б';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' КБ';
  return (n / 1048576).toFixed(1) + ' МБ';
}
function fmtDate(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}
function baseName(p) {
  p = String(p || '').replace(/\\/g, '/');
  if (p === '/' || p === '') return '/';
  return p.slice(p.lastIndexOf('/') + 1);
}
function joinPath(dir, name) {
  dir = String(dir || '/').replace(/\/+$/, '') || '/';
  if (name === undefined) return dir;
  return dir === '/' ? '/' + name : dir + '/' + name;
}

/* ================= Мост к ядру (Rust), с fallback-режимом в браузере ================= */
const Fallback = {
  tree: null,
  init() {
    if (this.tree) return;
    let t = null;
    try { t = JSON.parse(localStorage.getItem('multios.memfs')); } catch (e) { /* ignore */ }
    if (!t || !t['/']) {
      t = {
        '/': { dir: true }, '/Документы': { dir: true }, '/Картинки': { dir: true }, '/Загрузки': { dir: true },
        '/Документы/Добро пожаловать.txt': { dir: false, content: 'Добро пожаловать в MultiOS!\n\nЭто демо-режим в браузере. Запустите app.py, чтобы использовать файловую систему через Rust-ядро.\n' },
        '/Документы/список дел.txt': { dir: false, content: '— открыть Finder\n— посчитать 15% от 2400\n— записать заметку\n' },
        '/Документы/расчёт.txt': { dir: false, content: 'Бюджет на месяц\nАренда: 30000\nИнтернет: 700\nПродукты: 12000\nИтого: 42700\n' }
      };
    }
    this.tree = t;
    this.save();
  },
  save() { try { localStorage.setItem('multios.memfs', JSON.stringify(this.tree)); } catch (e) { /* ignore */ } },
  norm(p) {
    p = String(p || '/').replace(/\\/g, '/');
    if (!p.startsWith('/')) p = '/' + p;
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return p || '/';
  },
  parent(p) { p = this.norm(p); if (p === '/') return '/'; const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); },
  baseName(p) { p = this.norm(p); return p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1); },
  call(method, params) {
    this.init();
    const t = this.tree, nm = this, now = nowMs();
    const norm = this.norm.bind(this), parent = this.parent.bind(this);
    switch (method) {
      case 'ping': return { ok: true, result: { pong: true, kernel: 'memfs' } };
      case 'sys.info':
        return { ok: true, result: { hostname: 'MultiOS', username: 'user', os: 'browser', os_version: 'веб-превью', cpu: 'JavaScript', cpu_count: navigator.hardwareConcurrency || 4, mem_total: 0, mem_avail: 0, mem_used_percent: 0, time_ms: now } };
      case 'fs.root': return { ok: true, result: { root: 'memfs', display: '~/MultiOS' } };
      case 'fs.seed': return { ok: true, result: { seeded: true } };
      case 'fs.list': {
        const dir = norm(params.path || '/');
        if (!t[dir] || !t[dir].dir) return { ok: false, error: 'Папка не найдена' };
        const items = Object.keys(t).filter(k => k !== '/' && parent(k) === dir).map(k => ({ name: nm.baseName(k), path: k, is_dir: !!t[k].dir, size: t[k].dir ? 0 : (t[k].content || '').length, modified: t[k].m || now }));
        items.sort((a, b) => (b.is_dir - a.is_dir) || a.name.localeCompare(b.name, 'ru'));
        return { ok: true, result: { path: dir, root: 'memfs', items } };
      }
      case 'fs.read': {
        const p = norm(params.path);
        if (!t[p] || t[p].dir) return { ok: false, error: 'Файл не найден' };
        return { ok: true, result: { content: t[p].content || '', size: (t[p].content || '').length } };
      }
      case 'fs.write': {
        const p = norm(params.path), par = parent(p);
        let cur = '';
        par.split('/').filter(Boolean).forEach(seg => { cur += '/' + seg; if (!t[cur]) t[cur] = { dir: true, m: now }; });
        if (!t[par]) t[par] = { dir: true, m: now };
        if (!t[par].dir) return { ok: false, error: 'Нет такой папки' };
        t[p] = { dir: false, content: String(params.content || ''), m: now };
        this.save(); return { ok: true, result: { path: p } };
      }
      case 'fs.mkdir': {
        const p = norm(params.path);
        if (t[p]) return { ok: true, result: { path: p } };
        if (!t[parent(p)]) return { ok: false, error: 'Нет такой папки' };
        t[p] = { dir: true, m: now };
        this.save(); return { ok: true, result: { path: p } };
      }
      case 'fs.delete': {
        const p = norm(params.path);
        if (!t[p]) return { ok: false, error: 'Не найдено' };
        Object.keys(t).forEach(k => { if (k === p || k.startsWith(p + '/')) delete t[k]; });
        this.save(); return { ok: true, result: { deleted: p } };
      }
      case 'fs.rename': {
        const a = norm(params.from), b = norm(params.to);
        if (!t[a] || t[b]) return { ok: false, error: 'Нельзя переименовать' };
        const moved = {};
        Object.keys(t).forEach(k => { if (k === a || k.startsWith(a + '/')) moved[b + k.slice(a.length)] = t[k]; });
        Object.keys(t).forEach(k => { if (k === a || k.startsWith(a + '/')) delete t[k]; });
        Object.assign(t, moved);
        this.save(); return { ok: true, result: { from: a, to: b } };
      }
    }
    return { ok: false, error: 'Неизвестный метод' };
  }
};

async function kern(method, params) {
  params = params || {};
  if (window.pywebview && pywebview.api && typeof pywebview.api.call === 'function') {
    try {
      const r = await pywebview.api.call(String(method), params);
      return r || { ok: false, error: 'Нет ответа ядра' };
    } catch (e) { return { ok: false, error: String(e) }; }
  }
  return Fallback.call(method, params);
}

/* ================= Иконки (SVG) ================= */
const iconFinder = `<svg viewBox="0 0 64 64"><defs><linearGradient id="if" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5ac8fa"/><stop offset="1" stop-color="#0a84ff"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="14" fill="url(#if)"/><circle cx="22" cy="25" r="3" fill="#fff"/><circle cx="42" cy="25" r="3" fill="#fff"/><path d="M18 36 q14 14 28 0" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></svg>`;
const iconLaunchpad = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#8e949e"/><g fill="#ffffff">${[17, 32, 47].map(y => [17, 32, 47].map(x => `<circle cx="${x}" cy="${y}" r="4.4"/>`).join('')).join('')}</g><g>${['#ff6b6b', '#ffd93d', '#51cf66', '#4d96ff', '#b388ff', '#ff9f43', '#22d3ee', '#f472b6', '#a3e635'].map((c, i) => { const x = 17 + (i % 3) * 15, y = 17 + Math.floor(i / 3) * 15; return `<circle cx="${x}" cy="${y}" r="3.4" fill="${c}"/>`; }).join('')}</g></svg>`;
const iconTextEdit = `<svg viewBox="0 0 64 64"><defs><clipPath id="te"><rect x="2" y="2" width="60" height="60" rx="14"/></clipPath></defs><rect x="2" y="2" width="60" height="60" rx="14" fill="#ffffff"/><g clip-path="url(#te)"><rect x="0" y="0" width="64" height="14" fill="#f2f2f7"/><rect x="14" y="24" width="36" height="5" rx="2.5" fill="#d1d1d6"/><rect x="14" y="33" width="30" height="5" rx="2.5" fill="#d1d1d6"/><rect x="14" y="42" width="22" height="5" rx="2.5" fill="#d1d1d6"/><path d="M38 46 l14 -24 a3 3 0 0 0 -5 -3 l-20 14 z" fill="#ff9f0a"/></g></svg>`;
const iconNotes = `<svg viewBox="0 0 64 64"><defs><clipPath id="nt"><rect x="2" y="2" width="60" height="60" rx="14"/></clipPath></defs><rect x="2" y="2" width="60" height="60" rx="14" fill="#fff"/><g clip-path="url(#nt)"><rect x="0" y="0" width="64" height="20" fill="#ffd60a"/><g stroke="#e6e6eb" stroke-width="3"><line x1="14" y1="30" x2="50" y2="30"/><line x1="14" y1="38" x2="50" y2="38"/><line x1="14" y1="46" x2="46" y2="46"/></g></g></svg>`;
const iconCalc = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#2c2c2e"/><rect x="10" y="9" width="44" height="13" rx="4" fill="#3a3a3c"/><g fill="#a1a1a6">${[28, 38, 48].map(y => [15, 26, 37].map(x => `<circle cx="${x}" cy="${y}" r="4"/>`).join('')).join('')}</g><g fill="#ffffff">${[28, 38, 48].map(y => [15, 26, 37].map(x => `<circle cx="${x}" cy="${y}" r="1.8"/>`).join('')).join('')}</g><g fill="#ff9f0a">${[28, 38, 48].map(y => `<circle cx="49" cy="${y}" r="4"/>`).join('')}</g></svg>`;
const iconTerminal = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#1c1c1e"/><rect x="2" y="2" width="60" height="13" fill="#3a3a3c"/><circle cx="35" cy="8.5" r="3" fill="#30d158"/><path d="M16 30 l8 6 -8 6" fill="none" stroke="#30d158" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><line x1="30" y1="44" x2="46" y2="44" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/></svg>`;
const iconCalendar = () => {
  const d = new Date();
  const dow = d.toLocaleDateString('ru-RU', { weekday: 'short' }).toUpperCase();
  const day = d.getDate();
  return `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#fff"/><path d="M2 22 v34 a8 8 0 0 0 8 8 h44 a8 8 0 0 0 8 -8 V22 z" fill="#fff"/><path d="M2 18 a8 8 0 0 1 8 -8 h44 a8 8 0 0 1 8 8 v6 H2 z" fill="#ff3b30"/><text x="32" y="38" text-anchor="middle" font-size="11" font-weight="800" fill="#ff3b30">${esc(dow)}</text><text x="32" y="56" text-anchor="middle" font-size="24" font-weight="700" fill="#1c1c1e">${day}</text></svg>`;
};
const iconPhotos = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#fff"/><g transform="translate(32 32)">${['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#af52de', '#ff2d55'].map((c, i) => `<ellipse cx="0" cy="-13" rx="5" ry="11" fill="${c}" transform="rotate(${i * 45})"/>`).join('')}<circle r="6" fill="#fff"/></g></svg>`;
const iconSettings = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#8e8e93"/><g transform="translate(32 32)">${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<rect x="-3.5" y="-22" width="7" height="11" rx="2" fill="#ffffff" transform="rotate(${a})"/>`).join('')}<circle r="15" fill="#ffffff"/><circle r="7.5" fill="#8e8e93"/></g></svg>`;

const iconFolder = `<svg viewBox="0 0 64 64"><defs><linearGradient id="fd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd0ff"/><stop offset="1" stop-color="#2b82ec"/></linearGradient></defs><path d="M6 14 a6 6 0 0 1 6 -6 h12 l7 8 h21 a6 6 0 0 1 6 6 v26 a6 6 0 0 1 -6 6 H12 a6 6 0 0 1 -6 -6 z" fill="url(#fd)"/></svg>`;
const iconFile = (name) => {
  const ext = (name || '').split('.').pop().toLowerCase();
  return `<svg viewBox="0 0 64 64"><rect x="7" y="3" width="50" height="58" rx="5" fill="#ffffff" stroke="#d1d1d6" stroke-width="1.5"/><rect x="24" y="2" width="18" height="16" rx="3" fill="#f2f2f7"/><path d="M24 6 h18 v6 H24 z" fill="#c7c7cc"/><text x="32" y="52" text-anchor="middle" font-size="15" font-weight="700" fill="#8e8e93">${esc(ext)}</text></svg>`;
};
function iconFor(item) {
  if (item.is_dir) return iconFolder;
  return iconFile(item.name);
}

function iconHtml(appId) {
  if (appId === 'finder') return iconFinder;
  if (appId === 'launchpad') return iconLaunchpad;
  if (appId === 'textedit') return iconTextEdit;
  if (appId === 'notes') return iconNotes;
  if (appId === 'calculator') return iconCalc;
  if (appId === 'terminal') return iconTerminal;
  if (appId === 'calendar') return iconCalendar();
  if (appId === 'photos') return iconPhotos;
  if (appId === 'settings') return iconSettings;
  if (appId === 'trash') return `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#b9b9be"/><path d="M18 22 h28 l-2 32 c-4 7 -20 7 -24 0 z" fill="#e8e8ed" stroke="#c7c7cc"/><rect x="16" y="14" width="32" height="5" rx="2.5" fill="#8e8e93"/><g stroke="#c7c7cc" stroke-width="2"><line x1="24" y1="26" x2="24" y2="48"/><line x1="32" y1="26" x2="32" y2="48"/><line x1="40" y1="26" x2="40" y2="48"/></g></svg>`;
  return iconFinder;
}

/* ================= Настройки ================= */
const DEFAULT_SETTINGS = { theme: 'light', wallpaper: 'wp0', accent: '#0a84ff', dockSize: 52, desktopIcons: true, brightness: 100 };
let settings = Object.assign({}, DEFAULT_SETTINGS, (() => { try { return JSON.parse(localStorage.getItem('multios.settings') || '{}'); } catch (e) { return {}; } })());
function saveSettings() { localStorage.setItem('multios.settings', JSON.stringify(settings)); }
const WALLPAPERS = [
  { id: 'wp0', label: 'Сонома', css: 'linear-gradient(150deg,#0b1230,#1a2f6e 34%,#2f6fb9 62%,#7cb8e8)' },
  { id: 'wp2', label: 'Океан', css: 'linear-gradient(150deg,#0f2027,#203a43,#2c5364)' },
  { id: 'wp3', label: 'Закат', css: 'linear-gradient(155deg,#42275a,#734b6d,#a76f8f,#e7a6b0)' },
  { id: 'wp4', label: 'Изумруд', css: 'linear-gradient(160deg,#11998e,#38aa8f,#7fd1b9)' },
  { id: 'wp5', label: 'Графит', css: 'linear-gradient(155deg,#101010,#2b2b33,#4b4b57)' }
];
const ACCENTS = ['#0a84ff', '#0071e3', '#34c759', '#ff9f0a', '#ff2d55', '#af52de', '#00c7be'];
function applySettings() {
  document.body.classList.toggle('dark', settings.theme === 'dark');
  document.documentElement.style.setProperty('--accent', settings.accent);
  const wp = $('#wallpaper');
  wp.className = settings.wallpaper || 'wp0';
  wp.style.filter = settings.brightness !== 100 ? `brightness(${settings.brightness / 100})` : '';
  $('#desktop-icons').style.display = settings.desktopIcons ? '' : 'none';
  document.documentElement.style.setProperty('--dock-size', settings.dockSize + 'px');
  if ($('#cc-dark')) {
    $('#cc-dark').classList.toggle('on', settings.theme === 'dark');
  }
  const pct = Math.round(((settings.brightness - 40) / 100) * 100);
  if ($('#cc-brightness')) $('#cc-brightness').value = settings.brightness;
  renderDesktopIcons();
}
function setTheme(t) { settings.theme = t; saveSettings(); applySettings(); patchOpenSettings(); }
function patchOpenSettings() {
  const win = WM && WM.wins.get('settings');
  if (win && win.app.render && typeof win.app.render === 'function') win.app.render(win);
}

/* ================= Тосты ================= */
function toast(msg) {
  const box = $('#toasts');
  const t = el('div', 'toast', esc(msg));
  box.appendChild(t);
  setTimeout(() => { t.classList.add('bye'); setTimeout(() => t.remove(), 350); }, 2600);
}

/* ================= Диалоги ================= */
function dialog(opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const root = $('#dialog-root');
    const veil = el('div', 'dlg-veil');
    const dlg = el('div', 'dlg');
    const btns = el('div', 'dlg-btns');
    const okB = el('button', 'mac-btn primary', esc(opts.okLabel || 'ОК'));
    const cancelB = el('button', 'mac-btn', esc(opts.cancelLabel || 'Отмена'));
    dlg.appendChild(el('div', 'dlg-title', esc(opts.title || 'MultiOS')));
    const body = el('div', 'dlg-body');
    body.appendChild(el('span', null, esc(opts.message || '')));
    let input = null;
    if (opts.input) {
      input = el('input', 'dlg-msg');
      if (opts.value !== undefined) input.value = opts.value;
      if (opts.placeholder) input.placeholder = opts.placeholder;
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); okB.click(); } };
      body.appendChild(input);
    }
    dlg.appendChild(body);
    if (opts.cancelLabel !== false) btns.appendChild(cancelB);
    btns.appendChild(okB);
    dlg.appendChild(btns);
    veil.appendChild(dlg);
    root.appendChild(veil);
    function finish(v) { veil.remove(); resolve(v); }
    cancelB.onclick = () => finish(null);
    okB.onclick = () => finish(input ? input.value : true);
    veil.addEventListener('mousedown', (e) => { if (e.target === veil) finish(null); });
    veil.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } });
    setTimeout(() => { if (input) input.select(); else okB.focus(); }, 30);
  });
}

/* ================= Регистрация по номеру ================= */
const ACCOUNT_KEY = 'multios.account';
function getAccount() { try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null'); } catch (e) { return null; } }
function saveAccount(a) { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a)); }
function fmtPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '').replace(/^8/, '7');
  const x = d.replace(/^7/, '');
  let out = '+7';
  if (x.length) out += ' (' + x.slice(0, 3);
  if (x.length >= 3) out += ') ' + x.slice(3, 6);
  if (x.length >= 6) out += '-' + x.slice(6, 8);
  if (x.length >= 8) out += '-' + x.slice(8, 10);
  return out;
}
function genTestCode() {
  const n = Math.floor(1000 + Math.random() * 9000);
  return String(n);
}
function showSignup() {
  const box = $('#signup');
  if (!box) return;
  box.hidden = false;
  let code = '0000', phoneDigits = '';
  const phoneIn = $('#signup-phone'), codeIn = $('#signup-code');
  const stepPhone = $('#signup-phone-step'), stepCode = $('#signup-code-step');
  const codeShow = $('#signup-test-code');
  phoneIn.value = '';
  codeIn.value = '';
  stepPhone.hidden = false; stepCode.hidden = true;
  const setStep = (s) => { stepPhone.hidden = s !== 'phone'; stepCode.hidden = s !== 'code'; };
  phoneIn.addEventListener('input', () => { phoneIn.value = fmtPhone(phoneIn.value); });
  $('#signup-next').onclick = () => {
    phoneDigits = phoneIn.value.replace(/\D/g, '');
    if (phoneDigits.length < 11) { toast('Введите номер полностью'); return; }
    code = genTestCode();
    codeShow.textContent = code;
    $('#signup-phone-show').textContent = fmtPhone(phoneDigits);
    $('#signup-phone').value = fmtPhone(phoneDigits);
    codeIn.value = '';
    setStep('code');
    setTimeout(() => codeIn.focus(), 30);
  };
  $('#signup-verify').onclick = () => {
    if (codeIn.value.trim() !== code) { toast('Неверный код. Тестовый код показан выше.'); codeIn.select && codeIn.select(); return; }
    const acc = { phone: fmtPhone(phoneDigits), code: code, at: nowMs() };
    saveAccount(acc);
    box.hidden = true;
    toast('Добро пожаловать, ' + acc.phone);
    renderAccountUI(acc);
  };
  $('#signup-back').onclick = () => setStep('phone');
  $('#signup-skip').onclick = () => { box.hidden = true; };
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#signup-verify').click(); });
  setTimeout(() => phoneIn.focus(), 30);
}
function renderAccountUI(acc) {
  const badge = $('#mb-account');
  if (badge) { badge.textContent = acc ? '👤' : '👤'; badge.title = acc ? 'Аккаунт: ' + acc.phone + ' (нажмите, чтобы выйти)' : 'Аккаунт'; }
}
function toggleAccount() {
  const acc = getAccount();
  if (!acc) { showSignup(); return; }
  dialog({ title: 'Аккаунт MultiOS', message: 'Номер: ' + acc.phone + '\n\nВыйти из аккаунта?', okLabel: 'Выйти', cancelLabel: 'Закрыть' }).then((ok) => {
    if (!ok) return;
    localStorage.removeItem(ACCOUNT_KEY);
    toast('Вы вышли из аккаунта');
    showSignup();
  });
}

/* ================= Часы ================= */
function tickClock() {
  const c = $('#mb-clock');
  const now = new Date();
  const fmt = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
  c.textContent = now.toLocaleDateString('ru-RU', fmt).replace(/\./g, '');
  const full = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  c.title = full;
  const bat = $('#mb-battery'); if (bat) bat.textContent = '🔋 100%';
}

/* ================= Менеджер окон ================= */
const WM = {
  wins: new Map(),
  active: null,
  z: 40,
  open(appId, opts) {
    let w = this.wins.get(appId);
    if (w) {
      if (w.minimized) this.restoreWin(w);
      if (w.app.onReopen && opts) w.app.onReopen(w, opts);
      this.focusWin(w);
      return w;
    }
    const app = APPS[appId];
    if (!app) return null;
    w = this.createWindow(app, opts);
    if (opts && opts.cwd) w.state = Object.assign(w.state || {}, { initialCwd: opts.cwd });
    this.wins.set(appId, w);
    return w;
  },
  createWindow(app, opts) {
    const winEl = el('div', 'window');
    const titlebar = el('div', 'titlebar');
    const traffic = el('div', 'traffic');
    const btnClose = el('button', 'tr-red');
    const btnMin = el('button', 'tr-yellow');
    const btnMax = el('button', 'tr-green');
    traffic.append(btnClose, btnMin, btnMax);
    const tt = el('div', 'title', esc(app.label));
    const spacer = el('div', null, '');
    spacer.style.width = '44px';
    titlebar.append(traffic, tt, spacer);
    const content = el('div', 'wcontent');
    if (app.id === 'terminal') content.classList.add('win-bg-alt');
    winEl.append(titlebar, content);
    [['nw', 'nwSE'], ['n', 'nSy'], ['ne', 'neSW'], ['e', 'ey'], ['s', 'sy'], ['w', 'wy'], ['se', 'seNW'], ['sw', 'swNE']].forEach(([cls, dir]) => {
      winEl.appendChild(el('div', 'rs ' + cls)).dataset.dir = dir;
    });
    $('#windows').appendChild(winEl);
    const w = {
      appId: app.id, app: app, el: winEl, content,
      titlebar, setTitle: (t) => { tt.textContent = t; },
      minimized: false, maxed: false, state: {},
      setRun: () => updateDock()
    };
    w.setTitle(app.label);
    const W = this.viewportw, H = this.viewporth;
    const count = this.wins.size + 1;
    const wd = app.width || 560, ht = app.height || 400;
    const left = Math.max(24, Math.min(90 + (count % 6) * 34, W - wd - 20));
    const top = Math.max(30, Math.min(46 + (count % 5) * 26, H - ht - 30));
    winEl.style.cssText = `width:${wd}px;height:${ht}px;left:${left}px;top:${top}px;`;
    btnClose.onclick = (e) => { e.stopPropagation(); this.closeWin(w); };
    btnMin.onclick = (e) => { e.stopPropagation(); this.minimizeWin(w); };
    btnMax.onclick = (e) => { e.stopPropagation(); this.toggleMax(w); };
    this.makeDraggable(w);
    this.makeResizable(w);
    winEl.addEventListener('mousedown', () => this.focusWin(w));
    const self = this;
    setTimeout(() => { winEl.classList.add('show'); this.focusWin(w); if (app.build) app.build(w, opts || {}); }, 10);
    winEl.__w = w;
    return w;
  },
  get viewportw() { return $('#windows').clientWidth; },
  get viewporth() { return $('#windows').clientHeight; },
  makeDraggable(w) {
    const bar = w.titlebar;
    bar.addEventListener('mousedown', (e) => {
      if (e.target.closest('.traffic')) return;
      if (w.maxed) return;
      const elw = w.el;
      const sx = e.clientX, sy = e.clientY;
      const oL = elw.offsetLeft, oT = elw.offsetTop;
      const onMove = (ev) => {
        let nx = oL + (ev.clientX - sx), ny = oT + (ev.clientY - sy);
        nx = Math.max(-elw.offsetWidth + 120, Math.min(nx, window.innerWidth - 120));
        ny = Math.max(0, Math.min(ny, window.innerHeight - 60));
        elw.style.left = nx + 'px'; elw.style.top = ny + 'px';
      };
      const onUp = () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    bar.addEventListener('dblclick', (e) => { if (!e.target.closest('.traffic')) this.toggleMax(w); });
  },
  makeResizable(w) {
    const elw = w.el;
    $$('.rs', elw).forEach((h) => {
      h.addEventListener('mousedown', (e) => {
        e.preventDefault(); e.stopPropagation();
        const dir = h.dataset.dir;
        const sx = e.clientX, sy = e.clientY;
        const r = elw.getBoundingClientRect();
        const oW = r.width, oH = r.height, oL = elw.offsetLeft, oT = elw.offsetTop;
        const onMove = (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          if (dir.indexOf('e') >= 0) elw.style.width = Math.max(240, oW + dx) + 'px';
          if (dir.indexOf('s') >= 0) elw.style.height = Math.max(140, oH + dy) + 'px';
          if (dir.indexOf('w') >= 0) { const nw = Math.max(240, oW - dx); elw.style.width = nw + 'px'; elw.style.left = (oL + oW - nw) + 'px'; }
          if (dir.indexOf('n') >= 0) { const nh = Math.max(140, oH - dy); elw.style.height = nh + 'px'; elw.style.top = (oT + oH - nh) + 'px'; }
        };
        const onUp = () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    });
  },
  focusWin(w) {
    this.wins.forEach((ow) => ow.el.classList.remove('focused'));
    w.el.classList.add('focused');
    w.el.style.zIndex = ++this.z > 9000 ? this.z = 60 : this.z;
    this.active = w;
    $('#mb-app').textContent = w.app.label;
    renderMenus(w.appId);
  },
  minimizeWin(w) {
    if (w.maxed) this.toggleMax(w);
    w.minimized = true;
    w.el.classList.add('minimizing');
    setTimeout(() => { w.el.style.display = 'none'; w.el.classList.remove('minimizing', 'show'); }, 150);
    this.active = null;
    renderMenus('finder');
    updateDock();
  },
  restoreWin(w) {
    if (!w.minimized) return;
    w.minimized = false;
    w.el.style.display = 'flex';
    w.el.classList.add('show');
    this.focusWin(w);
    updateDock();
  },
  toggleMax(w) {
    if (w.minimized) this.restoreWin(w);
    if (w.maxed) {
      w.el.classList.remove('maximized');
      w.maxed = false;
      if (w.state.rect) { const r = w.state.rect; w.el.style.cssText = `width:${r.w}px;height:${r.h}px;left:${r.l}px;top:${r.t}px;`; }
    } else {
      const r = w.el.getBoundingClientRect();
      w.state.rect = { w: r.width, h: r.height, l: w.el.offsetLeft, t: w.el.offsetTop };
      w.el.classList.add('maximized');
      w.maxed = true;
    }
    this.focusWin(w);
  },
  closeWin(w) {
    w.el.classList.add('closing');
    setTimeout(() => {
      w.el.remove();
      WM.wins.delete(w.appId);
      if (WM.active === w) { WM.active = null; $('#mb-app').textContent = 'Finder'; renderMenus('finder'); }
      updateDock();
    }, 140);
  }
};

/* ================= Док ================= */
const DOCK_APPS = ['finder', 'launchpad', null, 'textedit', 'notes', 'calculator', 'terminal', 'calendar', 'photos', null, 'settings'];
function renderDock() {
  const dock = $('#dock');
  dock.innerHTML = '';
  dock.classList.add('dock-mag');
  DOCK_APPS.forEach((id) => {
    if (id === null) { dock.appendChild(el('div', 'dock-sep')); return; }
    const label = APPS[id] && APPS[id].label || id;
    const item = el('div', 'dock-item');
    item.dataset.app = id;
    item.appendChild(el('span', 'dock-label', esc(label)));
    const ic = el('button', 'dock-icon');
    ic.innerHTML = iconHtml(id);
    item.appendChild(ic);
    item.appendChild(el('span', 'dock-run'));
    ic.addEventListener('click', () => dockActivate(id));
    ic.addEventListener('contextmenu', (e) => { e.preventDefault(); dockContext(e, id); });
    dock.appendChild(item);
  });
  updateDock();
}
function updateDock() {
  $$('.dock-item').forEach((item) => {
    const id = item.dataset.app;
    const w = WM.wins.get(id);
    if (w) {
      item.classList.add('running');
      const dot = $('.dock-run', item);
      if (dot) dot.style.opacity = w.minimized ? '0.45' : '1';
    } else item.classList.remove('running');
  });
}
function dockActivate(id) {
  if (id === 'launchpad') { toggleLaunchpad(); return; }
  const w = WM.wins.get(id);
  if (w) {
    if (w.minimized) WM.restoreWin(w);
    else WM.focusWin(w);
  } else {
    WM.open(id, {});
    const found = WM.wins.get(id);
    if (found && found.el) {
      const ic = $(`.dock-item[data-app="${id}"] .dock-icon`);
      if (ic) { const it = ic.closest('.dock-item'); it.classList.add('bounce'); setTimeout(() => it.classList.remove('bounce'), 650); }
    }
  }
  closeAllPopups();
}
function dockContext(e, id) {
  e.preventDefault();
  const w = WM.wins.get(id);
  const items = [];
  if (w) {
    items.push({ label: w.minimized ? 'Показать' : 'Открыть', action: () => { w.minimized ? WM.restoreWin(w) : WM.focusWin(w); } });
    items.push({ label: 'Свернуть', action: () => WM.minimizeWin(w) });
    items.push({ sep: true });
    items.push({ label: 'Закрыть', action: () => WM.closeWin(w) });
  }
  showContext(e, items);
}
function dockMagnify(e) {
  const dock = $('#dock');
  const rect = dock.getBoundingClientRect();
  const base = settings.dockSize;
  const mouseX = e.clientX;
  $$('.dock-item', dock).forEach((item) => {
    const ic = $('.dock-icon', item);
    const ir = ic.getBoundingClientRect();
    const cx = ir.left + ir.width / 2;
    const dist = Math.abs(mouseX - cx);
    const effect = Math.max(0, 1 - dist / 130);
    const scale = 1 + 0.42 * effect;
    ic.style.transform = `scale(${scale})`;
    ic.parentElement.style.zIndex = effect > 0.5 ? 5 : '';
  });
}
function resetDock() {
  $$('#dock .dock-icon').forEach((ic) => { ic.style.transform = ''; });
}

/* ================= Меню-бар ================= */
function activeAppId() { return WM.active ? WM.active.appId : 'finder'; }
function menuFor(appId) {
  const base = [
    {
      label: 'Файл',
      items: [
        appId === 'finder' && { label: 'Новая папка', action: () => finderNewFolder() },
        appId === 'finder' && { label: 'Новый файл', action: () => finderNewFile() },
        appId === 'notes' && { label: 'Новая заметка', action: () => notesNew() },
        appId === 'textedit' && { label: 'Новый документ', action: () => teNew() },
        appId === 'textedit' && { label: 'Открыть…', action: () => teOpen() },
        appId === 'textedit' && { label: 'Сохранить', action: () => teSave() },
        null && { sep: true },
        { label: 'Закрыть окно', action: () => { if (WM.active) WM.closeWin(WM.active); } }
      ].filter(Boolean)
    },
    {
      label: 'Правка',
      items: [
        { label: 'Вырезать', action: () => document.execCommand('copy') && document.execCommand('cut') },
        { label: 'Копировать', action: () => document.execCommand('copy') },
        { label: 'Вставить', action: () => document.execCommand('paste') },
        { label: 'Выбрать всё', action: () => document.execCommand('selectAll') }
      ]
    },
    {
      label: 'Вид',
      items: [
        { label: settings.theme === 'dark' ? 'Светлый режим' : 'Тёмный режим', action: () => setTheme(settings.theme === 'dark' ? 'light' : 'dark') },
        { label: 'Сменить фон', action: () => { openApp('settings'); } },
        { label: 'Развернуть окно', action: () => { if (WM.active) WM.toggleMax(WM.active); } }
      ]
    },
    {
      label: 'Окно',
      items: [
        { label: 'Свернуть', action: () => { if (WM.active) WM.minimizeWin(WM.active); } },
        { label: 'Всё вперёд', action: () => { if (WM.active) WM.focusWin(WM.active); } }
      ]
    },
    {
      label: 'Справка',
      items: [
        { label: 'О MultiOS', action: showAbout }
      ]
    }
  ];
  return base;
}
function renderMenus(appId) {
  const nav = $('#mb-menus');
  nav.innerHTML = '';
  menuFor(appId).forEach((m) => {
    const b = el('button', 'mb-menu-btn', esc(m.label));
    b.addEventListener('click', (e) => { e.stopPropagation(); openMenu(m, b); });
    nav.appendChild(b);
  });
}
function openMenu(menu, button) {
  closeAllPopups();
  button.classList.add('open');
  const items = menu.items;
  const cm = el('div', 'ctx-menu mb-menu');
  items.forEach((it) => {
    if (it.sep) { cm.appendChild(el('div', 'ctx-sep')); return; }
    const ri = el('div', 'ctx-item', esc(it.label));
    ri.addEventListener('click', () => { closeAllPopups(); try { it.action(); } catch (e) { console.error(e); } });
    ri.addEventListener('mouseenter', () => { $$('.ctx-item', cm).forEach(x => x.classList.remove('sel')); ri.classList.add('sel'); });
    cm.appendChild(ri);
  });
  const r = button.getBoundingClientRect();
  cm.classList.add('mb-menu');
  cm.style.cssText = `left:${r.left + 6}px;top:${r.bottom + 2}px;`;
  document.body.appendChild(cm);
  setTimeout(() => { button.classList.remove('open'); }, 40);
  window.__menuOpen = { cm, button };
}
function closeAllPopups() {
  const mn = $('.ctx-menu.mb-menu'); if (mn) mn.remove();
  const cc = $('#control-center'); if (!cc.hidden) { cc.hidden = true; }
  const sp = $('#spotlight'); if (!sp.hidden) sp.hidden = true;
  const lp = $('#launchpad'); if (lp) lp.remove();
  $$('#mb-menus .open').forEach(x => x.classList.remove('open'));
}
function initMenubar() {
  $('#mb-logo').addEventListener('click', showAbout);
  const accBtn = $('#mb-account');
  if (accBtn) accBtn.addEventListener('click', toggleAccount);
  const vmBtn = $('#mb-vm');
  if (vmBtn) vmBtn.addEventListener('click', () => openApp('vm', {}));
  $('#mb-tools').addEventListener('click', openSpotlight);
  $('#mb-cc').addEventListener('click', (e) => { e.stopPropagation(); toggleControlCenter(); });
  $('#mb-clock').addEventListener('click', () => toast(tickTitle()));
  $('#os-traffic').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => { const a = b.dataset.a; if (a && window.apiHook && window.apiHook[a]) window.apiHook[a](); });
  });
  renderMenus('finder');
}
function tickTitle() {
  return new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function showAbout() {
  dialog({
    title: 'О MultiOS',
    message: 'MultiOS — macOS-подобный рабочий стол в окне.\n\nСтек: Python (pywebview) + Rust-ядро.\nВсе файлы живут в папке ~/MultiOS на вашем диске.'
  }).catch(() => {});
}

/* ================= Пункт управления ================= */
let wifiOn = true, btOn = true;
function initControlCenter() {
  $('#cc-wallpapers').innerHTML = '';
  WALLPAPERS.forEach((w) => {
    const s = el('div', 'cc-swatch' + (settings.wallpaper === w.id ? ' active' : ''));
    s.style.background = w.css;
    s.title = w.label;
    s.addEventListener('click', () => { settings.wallpaper = w.id; saveSettings(); applySettings(); syncCC(); });
    $('#cc-wallpapers').appendChild(s);
  });
  $('#cc-brightness').addEventListener('input', (e) => { settings.brightness = Number(e.target.value); saveSettings(); applySettings(); });
  $('#cc-dark').addEventListener('click', () => setTheme(settings.theme === 'dark' ? 'light' : 'dark'));
  $('#cc-wifi').addEventListener('click', () => { wifiOn = !wifiOn; syncCC(); });
  $('#cc-bt').addEventListener('click', () => { btOn = !btOn; syncCC(); });
  syncCC();
}
function syncCC() {
  $('#cc-wifi').classList.toggle('on', wifiOn);
  $('#cc-bt').classList.toggle('on', btOn);
  $('#cc-dark').classList.toggle('on', settings.theme === 'dark');
  $('#cc-brightness').value = settings.brightness;
}
function toggleControlCenter() {
  const cc = $('#control-center');
  closeAllPopups();
  cc.hidden = !cc.hidden;
}
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const cc = $('#control-center');
  if (!cc.hidden && !cc.contains(e.target)) closeAllPopups();
  else if (cc.hidden && !e.target.closest('.ctx-menu.mb-menu') && !e.target.closest('#mb-menus')) closeAllPopups();
  const sp = $('#spotlight');
  if (!sp.hidden && !e.target.closest('#spotlight')) sp.hidden = true;
  hideContext();
});

/* ================= Спотлайт ================= */
function openSpotlight() {
  closeAllPopups();
  const sp = $('#spotlight');
  sp.hidden = false;
  $('#spot-results').innerHTML = '';
  $('#spot-empty').style.display = 'block';
  $('#spot-empty').textContent = 'Введите запрос';
  const inp = $('#spot-input');
  inp.value = '';
  setTimeout(() => inp.focus(), 20);
  spotlightResults('', 0);
}
let spotSel = 0;
function spotlightQuery() {
  const q = $('#spot-input').value.trim();
  spotlightResults(q, 0);
}
function spotlightResults(q, sel) {
  const box = $('#spot-results');
  box.innerHTML = '';
  const rows = [];
  if (q) {
    Object.keys(APPS).forEach((id) => {
      if (id === 'launchpad') return;
      const a = APPS[id];
      if (a.label.toLowerCase().includes(q.toLowerCase())) rows.push({ type: 'app', id, label: a.label, hint: 'Приложение' });
    });
    const ev = safeEval(q);
    if (ev !== null) rows.push({ type: 'calc', label: '= ' + fmtNum(ev), hint: 'Вычисление' });
    const m = q.match(/^(\d+(?:\.\d+)?)\s*%\s*(?:от|of)\s*(\d+(?:\.\d+)?)/i);
    if (m) rows.push({ type: 'calc', label: m[1] + '% от ' + m[2] + ' = ' + fmtNum((parseFloat(m[1]) / 100) * parseFloat(m[2])), hint: 'Процент' });
    if (/тём|dark|тема/i.test(q)) rows.push({ type: 'act', act: () => setTheme('dark'), label: 'Включить тёмный режим' });
    if (/светл|light/i.test(q)) rows.push({ type: 'act', act: () => setTheme('light'), label: 'Включить светлый режим' });
    if (/настрой/i.test(q)) rows.push({ type: 'app', id: 'settings', label: 'Настройки', hint: 'Приложение' });
  }
  $('#spot-empty').style.display = rows.length ? 'none' : '';
  if (!rows.length) { $('#spot-empty').style.display = 'block'; $('#spot-empty').textContent = q ? 'Ничего не найдено' : 'Введите запрос'; return; }
  rows.forEach((r, i) => {
    const row = el('div', 'spot-res' + (i === sel ? ' sel' : ''));
    if (r.type === 'app') { row.appendChild(el('span', 'sr-ic', iconHtml(r.id))); row.appendChild(el('span', null, esc(r.label))); row.appendChild(el('small', null, esc(r.hint))); }
    else { row.appendChild(el('span', 'sr-ic', '🔢')); row.appendChild(el('span', null, esc(r.label))); }
    row.addEventListener('click', () => { spClose(); if (r.type === 'app') openApp(r.id, {}); else if (r.type === 'act') r.act(); });
    row.addEventListener('mouseenter', () => { box.querySelectorAll('.spot-res').forEach(x => x.classList.remove('sel')); row.classList.add('sel'); });
    box.appendChild(row);
  });
  spotSel = sel;
}
function spClose() { $('#spotlight').hidden = true; }
function initSpotlight() {
  $('#spot-input').addEventListener('input', spotlightQuery);
  $('#spot-input').addEventListener('keydown', (e) => {
    const rows = $$('.spot-res');
    if (e.key === 'ArrowDown') { e.preventDefault(); spotlightResults($('#spot-input').value.trim().replace(/^\s+$/, ''), Math.min(spotSel + 1, rows.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); spotlightResults($('#spot-input').value.trim(), Math.max(0, spotSel - 1)); }
    else if (e.key === 'Enter') { const r = rows[spotSel]; if (r) r.click(); }
    else if (e.key === 'Escape') { e.stopPropagation(); spClose(); }
  });
}

/* ================= Контекстное меню ================= */
function showContext(e, items) {
  hideContext();
  const cm = el('div', 'ctx-menu');
  items.forEach((it) => {
    if (it.sep || it === null) { cm.appendChild(el('div', 'ctx-sep')); return; }
    const ri = el('div', 'ctx-item' + (it.danger ? ' danger' : ''), esc(it.label));
    ri.addEventListener('click', () => { hideContext(); try { it.action(); } catch (err) { console.error(err); } });
    cm.appendChild(ri);
  });
  document.body.appendChild(cm);
  cm.style.cssText = '';
  const r = cm.getBoundingClientRect();
  cm.style.left = Math.min(e.clientX, window.innerWidth - r.width - 8) + 'px';
  cm.style.top = Math.min(e.clientY, window.innerHeight - r.height - 8) + 'px';
  window.__ctx = cm;
}
function hideContext() { const c = window.__ctx; if (c) { c.remove(); window.__ctx = null; } }

/* ================= Launchpad ================= */
function toggleLaunchpad() {
  const lp = $('#launchpad');
  if (lp) { lp.remove(); return; }
  closeAllPopups();
  const ov = el('div', 'launchpad');
  ov.id = 'launchpad';
  const grid = el('div', 'lp-grid');
  Object.keys(APPS).forEach((id) => {
    if (id === 'launchpad') return;
    const item = el('div', 'lp-item');
    item.appendChild(el('div', 'lp-ic', iconHtml(id)));
    item.appendChild(el('div', 'lp-lbl', esc(APPS[id].label)));
    item.addEventListener('click', () => { ov.remove(); openApp(id, {}); });
    grid.appendChild(item);
  });
  ov.appendChild(grid);
  document.body.appendChild(ov);
  ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
}
function initLaunchpadShortcut() { /* handled in shortcuts */ }

/* ================= Вычисления ================= */
function safeEval(s) {
  s = String(s).replace(/[.,]/g, (m) => m === ',' ? '.' : m).replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\s/g, '');
  if (/^[\d+\-*/().%]+$/.test(s) && /\d/.test(s)) {
    try {
      const v = Function('"use strict";return (' + s + ');')();
      return typeof v === 'number' && isFinite(v) ? v : null;
    } catch (e) { return null; }
  }
  return null;
}
function fmtNum(n) {
  if (!isFinite(n)) return 'Ошибка';
  const r = Math.round(n * 1e10) / 1e10;
  return r.toLocaleString('ru-RU', { maximumFractionDigits: 10 });
}

/* ================= Приложения ================= */
const APPS = {
  finder: { id: 'finder', label: 'Finder', width: 680, height: 460, build: buildFinder, onReopen: finderReopen },
  launchpad: { id: 'launchpad', label: 'Launchpad' },
  textedit: { id: 'textedit', label: 'TextEdit', width: 600, height: 420, build: teBuild, onReopen: teReopen },
  notes: { id: 'notes', label: 'Заметки', width: 720, height: 460, build: notesBuild },
  calculator: { id: 'calculator', label: 'Калькулятор', width: 260, height: 400, build: calcBuild },
  terminal: { id: 'terminal', label: 'Терминал', width: 620, height: 380, build: termBuild },
  calendar: { id: 'calendar', label: 'Календарь', width: 700, height: 480, build: calBuild },
  photos: { id: 'photos', label: 'Фото', width: 660, height: 440, build: photosBuild },
  settings: { id: 'settings', label: 'Настройки', width: 720, height: 500, build: setBuild, render: setRender },
  signin: { id: 'signin', label: 'Аккаунт', width: 460, height: 360, build: signinBuild },
  vm: { id: 'vm', label: 'Виртуальная машина', width: 620, height: 460, build: vmBuild }
};
function openApp(id, opts) { return WM.open(id, opts); }

/* ---- Виртуальная машина / окружение разработчика ---- */
function vmBuild(w) {
  const root = el('div', 'set-body');
  root.style.height = '100%';
  w.content.appendChild(root);
  w.renderVM = async () => {
    root.innerHTML = '';
    root.appendChild(el('h2', 'set-h', 'Виртуальная машина и окружение'));
    root.appendChild(el('div', 'sub', 'MultiOS может работать как среда разработки: терминал, редактор, git и виртуальная машина Linux через WSL. Ниже — реальное состояние этой машины.'));
    const info = await kern('vm.info');
    const tools = (info && info.ok && info.result && info.result.tools) || {};
    const vm = (info && info.ok && info.result && info.result.vm) || {};
    if (!info || !info.ok) {
      const err = el('div', 'sub');
      err.style.marginTop = '16px';
      err.textContent = 'Rust-ядро недоступно: ' + ((info && info.error) || 'запустите app.py').toString();
      root.appendChild(err);
    }
    const box = el('div', 'sys-grid');
    box.style.marginTop = '18px';
    const dot = (ok) => `<span style="color:${ok ? '#30d158' : '#ff453a'}">●</span> `;
    box.append(el('span', null, '<b>Инструменты</b>'), el('span', null,
      dot(tools.git) + 'git &nbsp;' + dot(tools.vscode) + 'VS Code &nbsp;' + dot(tools.python) + 'Python &nbsp;' + dot(tools.rust) + 'Rust &nbsp;' + dot(tools.node) + 'Node &nbsp;' + dot(tools.docker) + 'Docker'));
    box.append(el('span', null, '<b>WSL</b>'), el('span', null, esc(vm.wsl_status || 'нет данных')));
    box.append(el('span', null, '<b>Гипервизор</b>'), el('span', null, dot(vm.hypervisor) + (vm.hypervisor ? 'Включён' : 'Не обнаружен')));
    box.append(el('span', null, '<b>Готовность VM</b>'), el('span', null,
      vm.ready ? '<span style="color:#30d158">● Готова к запуску Linux</span>' : '<span style="color:#ff9d0a">● Требуется установка WSL</span>'));
    root.appendChild(box);
    const row = el('div', 'set-row');
    const l = el('div', null);
    l.appendChild(el('div', 'lbl', 'Установить WSL (Ubuntu)'));
    l.appendChild(el('div', 'sub', vm.ready ? 'WSL уже установлен — можно запускать Linux-команды из терминала.' : 'Команда ниже требует запуска от администратора и перезагрузки.'));
    row.appendChild(l);
    const b = el('button', 'tbtn', vm.ready ? 'Проверить снова' : 'Команда установки');
    b.onclick = () => {
      if (vm.ready) { w.renderVM(); return; }
      dialog({ title: 'Установка WSL', message: 'Запустите в PowerShell от имени администратора:\n\nwsl --install -d Ubuntu\n\nПосле перезагрузки WSL появится здесь. Запуск из MultiOS без прав администратора невозможен.' }).catch(() => {});
    };
    row.appendChild(b);
    root.appendChild(row);
    const row2 = el('div', 'set-row');
    row2.appendChild(el('div', null, 'Открыть терминал для работы с проектом'));
    const tb = el('button', 'tbtn', 'Открыть терминал');
    tb.onclick = () => openTerminalHere('/');
    row2.appendChild(tb);
    root.appendChild(row2);
  };
  w.renderVM();
}
function vmInfoRefresh() { const w = WM.wins.get('vm'); if (w && w.renderVM) w.renderVM(); }

/* ---- Аккаунт / регистрация ---- */
function signinBuild(w) {
  const acc = getAccount();
  const root = el('div', 'set-body');
  root.appendChild(el('h2', 'set-h', 'Аккаунт MultiOS'));
  if (acc) {
    const p = el('div', 'set-row');
    p.appendChild(el('div', 'lbl', 'Номер телефона'));
    p.appendChild(el('div', null, esc(acc.phone)));
    root.appendChild(p);
    const row = el('div', 'set-row');
    row.appendChild(el('div', 'lbl', 'Тестовый код'));
    row.appendChild(el('div', null, esc(acc.code)));
    root.appendChild(row);
    const st = el('div', 'set-row');
    st.appendChild(el('div', null, 'Статус: <b>Вошёл</b>'));
    const b = el('button', 'tbtn', 'Выйти');
    b.onclick = () => {
      dialog({ title: 'Выход', message: 'Выйти из аккаунта?', okLabel: 'Выйти' }).then((ok) => {
        if (!ok) return; localStorage.removeItem(ACCOUNT_KEY); w.app.build(w); toast('Вышли из аккаунта');
      });
    };
    st.appendChild(b);
    root.appendChild(st);
  } else {
    root.appendChild(el('div', 'sub', 'Вы не вошли. Выйти из аккаунта или зарегистрироваться можно по номеру телефона.'));
    const b = el('button', 'mac-btn primary', 'Войти по номеру');
    b.style.marginTop = '16px';
    b.onclick = () => showSignup();
    root.appendChild(b);
  }
  const note = el('div', 'sub');
  note.textContent = 'SMS и звонки в демо-режиме не отправляются: тестовый код показывается на экране входа.';
  note.style.marginTop = '18px';
  root.appendChild(note);
  w.content.appendChild(root);
}

/* ---- Завершение (для .cmd/файлов) ---- */
function isTextName(name) { return /\.(txt|md|log|json|js|py|rs|html|css?|cfg|ini|lst|me)$/i.test(name); }

/* ---- Finder ---- */
function buildFinder(w, opts) {
  w.state.path = '/';
  w.state.initial = (opts && opts.path) || '/';
  w.state.history = ['/'];
  w.state.hindex = 0;
  w.state.view = 'icons';
  w.state.selected = null;
  const root = el('div', 'finder-root');
  root.style.cssText = 'display:flex;flex-direction:column;height:100%;';
  const tb = el('div', 'app-toolbar');
  const backB = el('button', 'tbtn prev-next', '‹');
  const fwdB = el('button', 'tbtn prev-next', '›');
  const title = el('span', 'tool-title', 'Имя текущей папки');
  const newF = el('button', 'tbtn', '＋ Папка');
  const newFile = el('button', 'tbtn', '＋ Файл');
  const seg = el('div', 'seg');
  const bIcons = el('button', 'grid'); bIcons.textContent = '☷';
  const bList = el('button', 'list'); bList.textContent = '≡';
  seg.append(bIcons, bList);
  tb.append(backB, fwdB, title, el('div', 'tool-spacer'), newF, newFile, seg);
  root.appendChild(tb);

  const mid = el('div');
  mid.style.cssText = 'display:flex;flex:1;min-height:0;';
  const sb = el('div', 'sidebar');
  const SBB = [{ label: 'Домой', path: '/', ic: '🏠' }, { label: 'Документы', path: '/Документы', ic: '📄' }, { label: 'Картинки', path: '/Картинки', ic: '🖼️' }, { label: 'Загрузки', path: '/Загрузки', ic: '⬇️' }];
  function renderSidebar() {
    sb.innerHTML = '';
    sb.appendChild(el('div', 'sb-lbl', 'Избранное'));
    SBB.forEach((b) => {
      const it = el('div', 'sb-item' + (b.path === w.state.path ? ' on' : ''));
      it.appendChild(el('span', 'ic', b.ic));
      it.appendChild(el('span', null, esc(b.label)));
      it.addEventListener('click', () => finderNav(w, b.path, true));
      sb.appendChild(it);
    });
    renderDevTools();
  }
  const body = el('div');
  body.style.cssText = 'flex:1;min-width:0;position:relative;overflow:auto;';
  mid.append(sb, body);
  const bar = el('div', 'statusbar'); bar.textContent = '';
  root.append(mid, bar);
  w.content.appendChild(root);

  async function go(path, push) {
    const r = await kern('fs.list', { path });
    if (!r.ok) { toast('Ошибка: ' + (r.error || '')); return false; }
    w.state.path = r.result.path;
    w.state.files = r.result.items;
    if (push) {
      w.state.history = w.state.history.slice(0, w.state.hindex + 1);
      w.state.history.push(r.result.path);
      w.state.hindex = w.state.history.length - 1;
    }
    w.state.selected = null;
    render();
    return true;
  }
  function render() {
    title.textContent = baseName(w.state.path) + ' — ' + w.state.files.length + ' объектов';
    backB.disabled = w.state.hindex <= 0;
    fwdB.disabled = w.state.hindex >= w.state.history.length - 1;
    renderSidebar();
    body.innerHTML = '';
    if (!w.state.files.length) { body.appendChild(el('div', 'empty-hint', 'Пустая папка')); return; }
    if (w.state.view === 'icons') {
      const g = el('div', 'finder-grid');
      w.state.files.forEach((f) => {
        const it = el('div', 'fg-item');
        it.dataset.path = f.path;
        it.appendChild(el('div', 'ic', iconFor(f)));
        it.appendChild(el('div', 'nm', esc(f.name)));
        it.addEventListener('dblclick', () => finderOpenItem(w, f));
        it.addEventListener('click', (e) => { e.stopPropagation(); w.state.selected = f; markSel(); });
        it.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); finderItemMenu(e, w, f); });
        g.appendChild(it);
      });
      body.appendChild(g);
      function markSel() {
        $$('.fg-item', g).forEach(x => x.classList.remove('selected'));
        $$('.fg-item', g).forEach(x => { if (x.dataset.path === (w.state.selected && w.state.selected.path)) x.classList.add('selected'); });
      }
    } else {
      const t = el('table', 'finder-list');
      const ts = [el('td', null, 'Имя'), el('td', null, 'Размер'), el('td', null, 'Изменён')];
      const hdr = el('tr', null); hdr.append(ts[0], ts[1], ts[2]); t.appendChild(hdr);
      w.state.files.forEach((f) => {
        const tr = el('tr', null);
        const tdN = el('td', null, '');
        tdN.appendChild(el('span', 'ic', iconFor(f)));
        tdN.appendChild(document.createTextNode(' ' + esc(f.name)));
        tdN.style.display = 'flex'; tdN.style.alignItems = 'center'; tdN.style.gap = '8px';
        tr.append(tdN, el('td', null, f.is_dir ? '—' : fmtSize(f.size)), el('td', null, fmtDate(f.modified)));
        tr.addEventListener('dblclick', () => finderOpenItem(w, f));
        tr.addEventListener('click', () => { w.state.selected = f; $$('tr', t).forEach(r => r.classList.remove('selected')); tr.classList.add('selected'); });
        tr.addEventListener('contextmenu', (e) => { e.preventDefault(); finderItemMenu(e, w, f); });
        t.appendChild(tr);
      });
      body.appendChild(t);
    }
    bar.textContent = (w.state.path === '/' ? 'MultiOS' : baseName(w.state.path)) + ' · объектов: ' + w.state.files.length;
  }
  function renderDevTools() {
    const devRow = el('div', 'finder-dev');
    devRow.appendChild(el('div', 'sb-lbl', 'Инструменты'));
    const mk = (label, fn) => { const b = el('button', 'tb', label); b.onclick = fn; devRow.appendChild(b); };
    mk('🧪 Открыть в IDE', openIDE);
    mk('💻 Терминал здесь', terminalHere);
    mk('⎇ Git-репозиторий', gitInfo);
    mk('⚙ Настройки аккаунта', () => openApp('signin', {}));
    sb.appendChild(devRow);
  }
  function openIDE() {
    const path = w.state.path === '/' ? '' : w.state.path;
    const r = window.pywebview && pywebview.api && pywebview.api.open_ide ? pywebview.api.open_ide(path) : null;
    if (r && r.then) r.then((res) => toast(res && res.ok ? 'Проект открыт в IDE' : 'IDE не найдена: ' + ((res && res.error) || 'установите VS Code')));
    else toast('IDE доступна только в настольном режиме');
  }
  function terminalHere() {
    if (typeof openTerminalHere === 'function') openTerminalHere(w.state.path);
  }
  function gitInfo() {
    const r = window.pywebview && pywebview.api && pywebview.api.git_info ? pywebview.api.git_info(w.state.path) : null;
    if (r && r.then) r.then((res) => {
      if (!res || !res.ok) { toast((res && res.error) || 'Не удалось получить данные Git'); return; }
      dialog({ title: 'Git', message: 'Ветка: ' + (res.branch || '—') + '\nИзменено: ' + res.changed + '\nПоследний коммит: ' + (res.last || '—') }).catch(() => {});
    });
    else toast('Git доступен только в настольном режиме');
  }

  backB.onclick = () => { if (w.state.hindex > 0) { w.state.hindex--; go(w.state.history[w.state.hindex], false); } };
  fwdB.onclick = () => { if (w.state.hindex < w.state.history.length - 1) { w.state.hindex++; go(w.state.history[w.state.hindex], false); } };
  newF.onclick = () => finderNewFolder(w);
  newFile.onclick = () => finderNewFile(w);
  bIcons.onclick = () => { w.state.view = 'icons'; bIcons.classList.add('on'); bList.classList.remove('on'); render(); };
  bList.onclick = () => { w.state.view = 'list'; bList.classList.add('on'); bIcons.classList.remove('on'); render(); };
  bIcons.classList.add('on');
  body.addEventListener('click', () => { w.state.selected = null; render(); });
  body.addEventListener('contextmenu', (e) => {
    if (e.target === body) { e.preventDefault(); finderBgMenu(e, w); }
  });
  w.content.appendChild(root);
  w.fn = { go, render };
  const initial = w.state.initial || '/';
  w.state.initial = undefined;
  w.state.history = [initial];
  w.state.hindex = 0;
  go(initial, false);
}
function finderReopen(w, opts) {
  if (opts && opts.path) { w.fn && w.fn.go(opts.path, true); }
}
function finderOpenItem(w, f) {
  if (f.is_dir) w.fn.go(f.path, true);
  else if (isTextName(f.name)) openApp('textedit', { path: f.path });
  else toast('Нет подходящего просмотрщика');
}
function finderNewFolder(w) {
  dialog({ title: 'Новая папка', message: 'Имя папки:', input: true, value: 'Новая папка' }).then(async (name) => {
    if (!name) return;
    const path = joinPath(w.state.path, name);
    const r = await kern('fs.mkdir', { path });
    r.ok ? (w.fn.go(w.state.path, false), toast('Папка создана')) : toast(r.error || 'Ошибка');
  });
}
function finderNewFile(w) {
  dialog({ title: 'Новый файл', message: 'Имя файла (например заметка.txt):', input: true, value: 'файл.txt' }).then(async (name) => {
    if (!name) return;
    const path = joinPath(w.state.path, name);
    const r = await kern('fs.write', { path, content: '' });
    r.ok ? (w.fn.go(w.state.path, false), toast('Файл создан')) : toast(r.error || 'Ошибка');
  });
}
async function finderRename(w, f) {
  const name = await dialog({ title: 'Переименовать', message: 'Новое имя:', input: true, value: f.name });
  if (!name || name === f.name) return;
  const to = joinPath(w.state.path, name);
  const r = await kern('fs.rename', { from: f.path, to });
  r.ok ? (w.fn.go(w.state.path, false), toast('Переименовано')) : toast(r.error || 'Ошибка');
}
async function finderDelete(w, f) {
  const p = f.is_dir ? 'всю папку и её содержимое' : 'файл';
  const ok = await dialog({ title: 'Удалить', message: `Удалить ${f.is_dir ? 'папку' : 'файл'} «${f.name}»${f.is_dir ? ' (безвозвратно)' : ''}?`, okLabel: 'Удалить', cancelLabel: 'Отмена' });
  if (!ok) return;
  const r = await kern('fs.delete', { path: f.path, recursive: true });
  r.ok ? (w.fn.go(w.state.path, false), toast('Удалено')) : toast(r.error || 'Ошибка');
}
function finderItemMenu(e, w, f) {
  showContext(e, [
    { label: 'Открыть', action: () => finderOpenItem(w, f) },
    { label: 'Переименовать', action: () => finderRename(w, f) },
    { sep: true },
    { label: 'Удалить', danger: true, action: () => finderDelete(w, f) }
  ]);
}
function finderBgMenu(e, w) {
  showContext(e, [
    { label: 'Новая папка', action: () => finderNewFolder(w) },
    { label: 'Новый файл', action: () => finderNewFile(w) },
    { sep: true },
    { label: 'Сменить фон', action: () => { openApp('settings'); } },
    { label: 'О MultiOS', action: showAbout }
  ]);
}

/* ---- TextEdit ---- */
async function collectFiles(path, out, depth) {
  const r = await kern('fs.list', { path });
  if (!r.ok) return;
  for (const f of r.result.items) {
    if (f.is_dir && depth > 0) await collectFiles(f.path, out, depth - 1);
    else if (!f.is_dir) out.push(f);
  }
}
function pickFileDialog() {
  return new Promise(async (resolve) => {
    const files = [];
    await collectFiles('/', files, 3);
    const veil = el('div', 'dlg-veil');
    const dlg = el('div', 'dlg');
    dlg.style.width = '430px';
    dlg.appendChild(el('div', 'dlg-title', 'Открыть файл'));
    const body = el('div', 'dlg-body');
    body.style.maxHeight = '320px'; body.style.overflow = 'auto';
    if (!files.length) body.appendChild(el('div', null, 'Файлов не найдено'));
    files.forEach((f) => {
      const row = el('div', 'rowfile');
      row.appendChild(el('span', 'ic', iconFor(f)));
      row.appendChild(el('span', 'nm', esc(f.name)));
      row.appendChild(el('span', 'mt', esc(f.path)));
      row.addEventListener('click', () => { veil.remove(); resolve(f.path); });
      body.appendChild(row);
    });
    dlg.appendChild(body);
    const btns = el('div', 'dlg-btns');
    const cancel = el('button', 'mac-btn', 'Отмена');
    cancel.onclick = () => { veil.remove(); resolve(null); };
    btns.appendChild(cancel);
    dlg.appendChild(btns);
    veil.appendChild(dlg);
    $('#dialog-root').appendChild(veil);
    veil.addEventListener('mousedown', (e) => { if (e.target === veil) { veil.remove(); resolve(null); } });
  });
}
function teBuild(w, opts) {
  w.state = { path: null, dirty: false };
  const root = el('div'); root.style.cssText = 'display:flex;flex-direction:column;height:100%;';
  const tb = el('div', 'app-toolbar');
  const bNew = el('button', 'tbtn', 'Новый');
  const bOpen = el('button', 'tbtn', 'Открыть…');
  const bSave = el('button', 'tbtn', 'Сохранить');
  const bA = el('button', 'tbtn', 'A−'); const bA2 = el('button', 'tbtn', 'A+');
  bA.style.marginLeft = 'auto';
  tb.append(bNew, bOpen, bSave, bA, bA2);
  const ta = el('textarea', 'te-area');
  ta.spellcheck = false;
  ta.placeholder = 'Начните печатать…';
  const bar = el('div', 'statusbar');
  root.append(tb, ta, bar);
  w.content.appendChild(root);
  w.content.style.display = 'flex'; w.content.style.flexDirection = 'column';
  let fontPx = 15;
  function status(t) { bar.textContent = t; }
  async function load(path) {
    const r = await kern('fs.read', { path });
    if (!r.ok) { toast(r.error || 'Не удалось открыть'); return; }
    w.state.path = path; w.state.dirty = false;
    ta.value = r.result.content;
    w.setTitle(baseName(path) + ' — TextEdit');
    status('Файл: ' + path);
  }
  async function doSave() {
    if (!w.state.path) {
      const name = await dialog({ title: 'Сохранить как', message: 'Имя файла:', input: true, value: 'Новый документ.txt' });
      if (!name) return;
      w.state.path = joinPath('/Документы', name);
    }
    const r = await kern('fs.write', { path: w.state.path, content: ta.value });
    if (r.ok) { w.state.dirty = false; w.setTitle(baseName(w.state.path) + ' — TextEdit'); status('Сохранено · ' + w.state.path); toast('Сохранено'); }
    else toast(r.error || 'Ошибка сохранения');
  }
  function doNew() {
    w.state.path = null; w.state.dirty = false; ta.value = ''; w.setTitle('Без названия — TextEdit'); status('Новый документ'); ta.focus();
  }
  async function doOpen() {
    const p = await pickFileDialog();
    if (p) load(p);
  }
  bNew.onclick = doNew;
  bOpen.onclick = doOpen;
  bSave.onclick = doSave;
  bA.onclick = () => { fontPx = Math.max(11, fontPx - 1); ta.style.fontSize = fontPx + 'px'; };
  bA2.onclick = () => { fontPx = Math.min(28, fontPx + 1); ta.style.fontSize = fontPx + 'px'; };
  ta.addEventListener('input', () => {
    w.state.dirty = true;
    w.setTitle('● ' + (w.state.path ? baseName(w.state.path) : 'Без названия') + ' — TextEdit');
  });
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); doSave(); } });
  w.fn = { load, doSave, doNew, doOpen };
  if (opts && opts.path) load(opts.path);
  else status('Новый документ');
}
function teReopen(w, opts) { if (opts && opts.path && w.fn) w.fn.load(opts.path); }
function teNew() { const w = WM.wins.get('textedit'); if (w && w.fn) w.fn.doNew(); }
function teSave() { const w = WM.wins.get('textedit'); if (w && w.fn) w.fn.doSave(); }
function teOpen() { const w = WM.wins.get('textedit'); if (w && w.fn) w.fn.doOpen(); }

/* ---- Заметки ---- */
const NOTES_KEY = 'multios.notes';
function loadNotes() { try { const a = JSON.parse(localStorage.getItem(NOTES_KEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function saveNotesArr(arr) { localStorage.setItem(NOTES_KEY, JSON.stringify(arr)); }
function notesBuild(w) {
  let notes = loadNotes();
  if (!notes.length) {
    notes.push({ id: 'n' + nowMs(), title: 'Добро пожаловать', body: 'Это приложение «Заметки».\n\nЗаметки сохраняются автоматически и остаются при следующем запуске.', updated: nowMs() });
    saveNotesArr(notes);
  }
  w.state = { notes, sel: notes[0].id };
  const root = el('div'); root.style.cssText = 'display:flex;flex-direction:column;height:100%;';
  const tb = el('div', 'app-toolbar');
  const bNew = el('button', 'tbtn', '＋ Заметка');
  const bDel = el('button', 'tbtn', 'Удалить');
  const count = el('span', 'tool-title'); count.style.marginLeft = 'auto';
  tb.append(bNew, bDel, count);
  const split = el('div', 'notes-split');
  const list = el('div', 'notes-list');
  const ed = el('div', 'notes-editor');
  const tInput = el('input', 'notes-title'); tInput.placeholder = 'Заголовок';
  const bArea = el('textarea', 'notes-body'); bArea.placeholder = 'Текст заметки…';
  ed.append(tInput, bArea);
  split.append(list, ed);
  root.append(tb, split);
  w.content.appendChild(root);
  w.content.style.display = 'flex'; w.content.style.flexDirection = 'column';
  function cur() { return notes.find(n => n.id === w.state.sel) || null; }
  function renderList() {
    list.innerHTML = '';
    notes.slice().sort((a, b) => b.updated - a.updated).forEach((n) => {
      const it = el('div', 'note-item' + (n.id === w.state.sel ? ' on' : ''));
      it.appendChild(el('div', 't', esc(n.title || 'Без названия')));
      it.appendChild(el('div', 's', esc((n.body || '').split('\n')[0].slice(0, 40) || 'Пустая заметка') + ' · ' + fmtDate(n.updated)));
      it.addEventListener('click', () => { w.state.sel = n.id; renderList(); renderEditor(); });
      list.appendChild(it);
    });
    count.textContent = 'Заметок: ' + notes.length;
  }
  function renderEditor() {
    const n = cur();
    if (!n) { tInput.value = ''; bArea.value = ''; return; }
    tInput.value = n.title; bArea.value = n.body;
  }
  function touch() {
    const n = cur(); if (!n) return;
    n.title = tInput.value; n.body = bArea.value; n.updated = nowMs();
    saveNotesArr(notes); renderList();
  }
  tInput.addEventListener('input', touch);
  bArea.addEventListener('input', touch);
  bNew.onclick = () => {
    const n = { id: 'n' + nowMs(), title: 'Новая заметка', body: '', updated: nowMs() };
    notes.push(n); saveNotesArr(notes); w.state.sel = n.id; renderList(); renderEditor(); tInput.focus(); tInput.select();
  };
  bDel.onclick = () => {
    const n = cur(); if (!n) return;
    dialog({ title: 'Удалить заметку', message: `Удалить «${n.title || 'Без названия'}»?`, okLabel: 'Удалить' }).then((ok) => {
      if (!ok) return;
      notes = notes.filter(x => x.id !== n.id);
      if (!notes.length) notes.push({ id: 'n' + nowMs(), title: 'Новая заметка', body: '', updated: nowMs() });
      saveNotesArr(notes); w.state.notes = notes; w.state.sel = notes[0].id; renderList(); renderEditor();
    });
  };
  w.fn = {
    newNote: () => bNew.click()
  };
  renderList(); renderEditor();
}
function notesNew() { const w = WM.wins.get('notes'); if (w && w.fn) w.fn.newNote(); }

/* ---- Калькулятор ---- */
function calcBuild(w) {
  const st = w.state;
  st.display = '0'; st.acc = null; st.op = null; st.waiting = false;
  const root = el('div', 'calc');
  const disp = el('div', 'calc-display', '0');
  const keys = el('div', 'calc-keys');
  root.append(disp, keys);
  w.content.appendChild(root);
  w.content.style.background = 'transparent';
  const operMap = { '÷': '/', '×': '*', '−': '-' };
  const layout = [
    ['AC', 'gray'], ['+/−', 'gray'], ['%', 'gray'], ['÷', 'orange'],
    ['7', 'darkc'], ['8', 'darkc'], ['9', 'darkc'], ['×', 'orange'],
    ['4', 'darkc'], ['5', 'darkc'], ['6', 'darkc'], ['−', 'orange'],
    ['1', 'darkc'], ['2', 'darkc'], ['3', 'darkc'], ['+', 'orange'],
    ['0', 'darkc zero'], ['.', 'darkc'], ['=', 'orange']
  ];
  function upd() { disp.textContent = st.display; }
  function calc(a, b, op) {
    const A = parseFloat(a), B = parseFloat(b);
    switch (op) { case '+': return A + B; case '-': return A - B; case '*': return A * B; case '/': return B === 0 ? NaN : A / B; }
    return B;
  }
  function press(k) {
    if (/[0-9]/.test(k)) {
      if (st.waiting || st.display === '0') { st.display = k; st.waiting = false; }
      else st.display += k;
    } else if (k === '.') {
      if (st.waiting) { st.display = '0.'; st.waiting = false; }
      else if (!st.display.includes('.')) st.display += '.';
    } else if (k === 'AC') {
      st.display = '0'; st.acc = null; st.op = null; st.waiting = false;
    } else if (k === '+/−') {
      if (st.display !== '0') st.display = st.display.startsWith('-') ? st.display.slice(1) : '-' + st.display;
    } else if (k === '%') {
      const v = parseFloat(st.display) / 100; st.display = String(Math.round(v * 1e10) / 1e10);
    } else if (['+', '−', '×', '÷'].includes(k)) {
      const o = operMap[k];
      if (st.op && !st.waiting) { const r = calc(st.acc, st.display, st.op); st.display = fmtCalc(r); }
      st.acc = st.display; st.op = o; st.waiting = true;
    } else if (k === '=') {
      if (st.op) { const r = calc(st.acc, st.display, st.op); st.display = fmtCalc(r); st.op = null; st.acc = null; st.waiting = true; }
    }
    upd();
    $$('.cbtn.orange', keys).forEach(b => b.classList.remove('act'));
    if (st.op) { const btn = $$('.cbtn.orange', keys).find(b => operMap[b.textContent] === st.op); if (btn) btn.classList.add('act'); }
  }
  function fmtCalc(n) {
    if (!isFinite(n)) return 'Ошибка';
    const r = Math.round(n * 1e10) / 1e10;
    return String(r);
  }
  layout.forEach(([k, cls]) => {
    const b = el('button', 'cbtn ' + cls, esc(k));
    b.addEventListener('click', () => press(k));
    keys.appendChild(b);
  });
  w.fn = { press };
  w.content.style.display = 'flex';
  root.style.flex = '1';
  upd();
}
function calcKeydown(e) {
  const w = WM.active;
  if (!w || w.appId !== 'calculator' || !w.fn) return;
  const k = e.key;
  let key = null;
  if (/^[0-9.]$/.test(k)) key = k;
  else if (k === '+' || k === '-' || k === '*' || k === '/') key = { '+': '+', '-': '−', '*': '×', '/': '÷' }[k];
  else if (k === 'Enter' || k === '=') key = '=';
  else if (k === 'Escape' || k === 'Delete') key = 'AC';
  else if (k === '%') key = '%';
  else if (k === 'Backspace') { const d = w.state.display; w.state.display = d.length > 1 ? d.slice(0, -1) : '0'; $('.calc-display', w.el).textContent = w.state.display; e.preventDefault(); return; }
  if (key) { e.preventDefault(); w.fn.press(key); }
}

/* ---- Терминал ---- */
function openTerminalHere(path) {
  const w = WM.wins.get('terminal');
  if (w) { WM.focusWin(w); return; }
  WM.open('terminal', { cwd: path || '/' });
}
function resolvePath(cwd, p) {
  if (!p) return cwd;
  p = p.replace(/\\/g, '/');
  const base = p.startsWith('/') ? [] : cwd.split('/').filter(Boolean);
  p.split('/').forEach((seg) => { if (!seg || seg === '.') return; if (seg === '..') base.pop(); else base.push(seg); });
  return '/' + base.join('/');
}
function termBuild(w) {
  w.state = { cwd: '/', hist: [], hi: -1, busy: false, initialCwd: w.state.initialCwd };
  if (w.state.initialCwd) w.state.cwd = w.state.initialCwd;
  const root = el('div', 'term');
  const out = el('div', 'term-out');
  const line = el('div', 'term-inputwrap');
  const pr = el('span', 'term-prompt');
  const input = el('input', 'term-input');
  input.spellcheck = false; input.autocomplete = 'off';
  line.append(pr, input);
  root.append(out, line);
  w.content.appendChild(root);
  w.content.style.display = 'flex';
  w.content.style.flexDirection = 'column';
  const SYS = { user: 'user', host: 'MultiOS' };
  function promptText() { const p = w.state.cwd; return `${SYS.user}@${SYS.host} ${p === '/' ? '~' : '~' + p} % `; }
  function refreshPrompt() { pr.textContent = promptText(); }
  function print(text, cls) { const d = el('div', cls || '', ''); d.textContent = text; out.appendChild(d); out.scrollTop = out.scrollHeight; }
  refreshPrompt();
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const cmd = input.value; input.value = ''; exec(cmd); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (w.state.hist.length) { w.state.hi = Math.max(0, w.state.hi - 1); input.value = w.state.hist[w.state.hi] || ''; } }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (w.state.hi < w.state.hist.length - 1) { w.state.hi++; input.value = w.state.hist[w.state.hi] || ''; } else { w.state.hi = w.state.hist.length; input.value = ''; } }
  });
  root.addEventListener('click', () => input.focus());
  setInterval(() => { if (WM.wins.get('terminal') === w && WM.active === w) input.focus(); }, 400);

  async function exec(cmdRaw) {
    const cmd = cmdRaw.trim();
    print(promptText() + cmdRaw, 'term-line');
    if (!cmd) return;
    if (w.state.hist[w.state.hist.length - 1] !== cmd) w.state.hist.push(cmd);
    w.state.hi = w.state.hist.length;
    const parts = cmd.split(/\s+/);
    const name = parts[0].toLowerCase();
    const rest = cmd.slice(parts[0].length).trim();
    try {
      if (name === 'help') {
        print('Доступные команды:\n  help            — этот список\n  ls [путь]       — содержимое папки\n  cd [путь]       — перейти в папку\n  pwd             — текущий путь\n  cat <файл>      — показать файл\n  echo <текст>    — вывести текст (или > файл — записать)\n  mkdir <имя>     — создать папку\n  touch <имя>     — создать пустой файл\n  rm <имя>        — удалить файл или папку\n  date            — дата и время\n  whoami          — имя пользователя\n  uname           — сведения о системе\n  sysinfo         — подробно о системе (Rust-ядро)\n  calc <выражение>— посчитать\n  open <приложение> — открыть приложение\n  theme dark|light — сменить тему\n  clear           — очистить экран');
      } else if (name === 'clear') {
        out.innerHTML = '';
      } else if (name === 'pwd') {
        print(w.state.cwd === '/' ? '~' : '~' + w.state.cwd);
      } else if (name === 'ls') {
        const p = resolvePath(w.state.cwd, parts.slice(1).join(' ') || '');
        const r = await kern('fs.list', { path: p });
        if (!r.ok) { print(r.error || 'Ошибка'); }
        else print(r.result.items.map(f => f.name + (f.is_dir ? '/' : '')).join('  ') || '(пусто)');
      } else if (name === 'cd') {
        const p = resolvePath(w.state.cwd, parts.slice(1).join(' ') || '/');
        const r = await kern('fs.list', { path: p });
        if (!r.ok) print('cd: нет такого каталога: ' + p);
        else { w.state.cwd = r.result.path; refreshPrompt(); }
      } else if (name === 'cat') {
        const p = resolvePath(w.state.cwd, parts.slice(1).join(' '));
        const r = await kern('fs.read', { path: p });
        if (!r.ok) print(r.error || 'Ошибка'); else print(r.result.content);
      } else if (name === 'echo') {
        const m = rest.match(/^(.*)\s>\s(.*)$/);
        if (m) {
          const p = resolvePath(w.state.cwd, m[2]);
          const r = await kern('fs.write', { path: p, content: m[1].replace(/^["']|["']$/g, '') + '\n' });
          if (!r.ok) print(r.error || 'Ошибка');
        } else print(rest.replace(/^["']|["']$/g, ''));
      } else if (name === 'mkdir') {
        const p = resolvePath(w.state.cwd, parts.slice(1).join(' '));
        if (!parts[1]) { print('usage: mkdir <имя>'); }
        else { const r = await kern('fs.mkdir', { path: p }); if (!r.ok) print(r.error || 'Ошибка'); }
      } else if (name === 'touch') {
        const p = resolvePath(w.state.cwd, parts.slice(1).join(' '));
        if (!parts[1]) { print('usage: touch <имя>'); }
        else { const r = await kern('fs.write', { path: p, content: '' }); if (!r.ok) print(r.error || 'Ошибка'); }
      } else if (name === 'rm') {
        const p = resolvePath(w.state.cwd, parts.slice(1).join(' '));
        if (!parts[1]) { print('usage: rm <имя>'); }
        else { const r = await kern('fs.delete', { path: p, recursive: true }); if (!r.ok) print(r.error || 'Ошибка'); }
      } else if (name === 'date') {
        print(new Date().toLocaleString('ru-RU'));
      } else if (name === 'whoami') {
        const r = await kern('sys.info');
        print(r.ok ? r.result.username : 'user');
      } else if (name === 'uname') {
        const r = await kern('sys.info');
        print(r.ok ? `${r.result.os} · ${r.result.os_version} · ${r.result.hostname}` : 'MultiOS');
      } else if (name === 'sysinfo') {
        const r = await kern('sys.info');
        if (r.ok) {
          const s = r.result;
          print(`Хост: ${s.hostname}\nПользователь: ${s.username}\nОС: ${s.os_version} (${s.os})\nЦП: ${s.cpu} (${s.cpu_count} ядер)\nПамять: ${fmtSize(s.mem_total - s.mem_avail)} / ${fmtSize(s.mem_total)} (${s.mem_used_percent}%)`);
        } else print(r.error || 'Ошибка');
      } else if (name === 'calc') {
        const v = safeEval(rest);
        print(v === null ? 'Не удалось вычислить' : '= ' + fmtNum(v));
      } else if (name === 'open') {
        const id = (parts[1] || '').toLowerCase();
        if (APPS[id]) { openApp(id, {}); } else print('Приложения: ' + Object.keys(APPS).filter(x => x !== 'launchpad').join(', '));
      } else if (name === 'theme') {
        if (parts[1] === 'dark' || parts[1] === 'light') setTheme(parts[1]); else print('usage: theme dark|light');
      } else if (name === 'sudo') {
        print('Пользователь не в списке sudoers. Об этом будет доложено.');
      } else {
        print(name + ': команда не найдена. Введите help');
      }
    } catch (err) { print('Ошибка: ' + err); }
  }
  w.fn = { focus: () => input.focus() };
  setTimeout(() => input.focus(), 60);
}

/* ---- Календарь ---- */
const CAL_DOWS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
function calBuild(w) {
  const now = new Date();
  w.state = { y: now.getFullYear(), m: now.getMonth() };
  const root = el('div', 'cal');
  const head = el('div', 'cal-head');
  const title = el('span', 'cal-title');
  const nav = el('div', 'cal-nav');
  const prev = el('button', 'tbtn', '‹');
  const next = el('button', 'tbtn', '›');
  const todayB = el('button', 'tbtn', 'Сегодня');
  nav.append(prev, todayB, next);
  head.append(title, nav);
  const grid = el('div', 'cal-grid');
  root.append(head, grid);
  w.content.appendChild(root);
  function render() {
    grid.innerHTML = '';
    CAL_DOWS.forEach(d => grid.appendChild(el('div', 'cal-dow', d)));
    const { y, m } = w.state;
    const first = new Date(y, m, 1);
    const offset = (first.getDay() + 6) % 7;
    const daysIn = new Date(y, m + 1, 0).getDate();
    const prevDays = new Date(y, m, 0).getDate();
    const today = new Date();
    const isToday = (d) => today.getFullYear() === y && today.getMonth() === m && today.getDate() === d;
    title.textContent = new Date(y, m, 1).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
    for (let i = offset - 1; i >= 0; i--) {
      const c = el('div', 'cal-cell other', prevDays - i);
      grid.appendChild(c);
    }
    for (let d = 1; d <= daysIn; d++) {
      const c = el('div', 'cal-cell' + (isToday(d) ? ' today' : ''), d);
      grid.appendChild(c);
    }
    const used = offset + daysIn;
    const remain = (7 - used % 7) % 7;
    for (let i = 1; i <= remain; i++) {
      const c = el('div', 'cal-cell other', i);
      grid.appendChild(c);
    }
  }
  prev.onclick = () => { if (w.state.m === 0) { w.state.m = 11; w.state.y--; } else w.state.m--; render(); };
  next.onclick = () => { if (w.state.m === 11) { w.state.m = 0; w.state.y++; } else w.state.m++; render(); };
  todayB.onclick = () => { const n = new Date(); w.state.y = n.getFullYear(); w.state.m = n.getMonth(); render(); };
  render();
}

/* ---- Фото ---- */
const PHOTOS = [
  { e: '🌄', g: 'linear-gradient(135deg,#f6d365,#fda085)', c: 'Рассвет' },
  { e: '🌊', g: 'linear-gradient(135deg,#4facfe,#00f2fe)', c: 'Море' },
  { e: '🏔️', g: 'linear-gradient(135deg,#a18cd1,#fbc2eb)', c: 'Горы' },
  { e: '🌸', g: 'linear-gradient(135deg,#f093fb,#f5576c)', c: 'Цветы' },
  { e: '🌲', g: 'linear-gradient(135deg,#11998e,#38ef7d)', c: 'Лес' },
  { e: '🌆', g: 'linear-gradient(135deg,#0f0c29,#302b63,#24243e)', c: 'Город ночью' },
  { e: '🏜️', g: 'linear-gradient(135deg,#fa709a,#fee140)', c: 'Пустыня' },
  { e: '🪐', g: 'linear-gradient(135deg,#41295a,#2f0743)', c: 'Космос' },
  { e: '❄️', g: 'linear-gradient(135deg,#83a4d4,#b6fbff)', c: 'Зима' },
  { e: '🍂', g: 'linear-gradient(135deg,#e96443,#904e95)', c: 'Осень' },
  { e: '🌌', g: 'linear-gradient(135deg,#141e30,#243b55)', c: 'Млечный путь' },
  { e: '🌺', g: 'linear-gradient(135deg,#ff9a9e,#fecfef)', c: 'Тропики' }
];
function photosBuild(w) {
  const root = el('div');
  root.style.cssText = 'position:relative;height:100%;overflow:auto;';
  const grid = el('div', 'photos');
  PHOTOS.forEach((p, i) => {
    const pc = el('div', 'photo', esc(p.e));
    pc.style.background = p.g;
    pc.title = p.c;
    pc.addEventListener('click', () => {
      const zoom = el('div', 'photos-zoom');
      zoom.appendChild(el('div', 'big', esc(p.e)));
      zoom.appendChild(el('div', 'cap', esc(p.c) + ' · ' + (i + 1)));
      zoom.addEventListener('click', () => zoom.remove());
      root.appendChild(zoom);
    });
    grid.appendChild(pc);
  });
  root.appendChild(grid);
  w.content.appendChild(root);
}

/* ---- Настройки ---- */
let setSec = 'appearance';
function setBuild(w) {
  const root = el('div', 'set');
  const side = el('div', 'set-side');
  const body = el('div', 'set-body');
  const secs = [
    { id: 'appearance', label: 'Оформление', ic: '🎨' },
    { id: 'system', label: 'Система', ic: '💻' }
  ];
  if (typeof vmBuild === 'function' && !secs.some(s => s.id === 'vm')) secs.push({ id: 'vm', label: 'Виртуальная машина', ic: '🐧' });
  secs.forEach((s) => {
    const it = el('div', 'set-item' + (s.id === setSec ? ' on' : ''));
    it.appendChild(el('span', null, s.ic));
    it.appendChild(el('span', null, esc(s.label)));
    it.addEventListener('click', () => { setSec = s.id; root.querySelectorAll('.set-item').forEach(x => x.classList.remove('on')); it.classList.add('on'); render(); });
    side.appendChild(it);
  });
  root.append(side, body);
  w.content.appendChild(root);
  w.setBodyEl = body;
  async function render() {
    body.innerHTML = '';
    body.style.padding = '';
    if (setSec === 'appearance') {
      body.appendChild(el('h2', 'set-h', 'Оформление'));
      const rowT = el('div', 'set-row');
      const l1 = el('div', null); l1.appendChild(el('div', 'lbl', 'Внешний вид')); l1.appendChild(el('div', 'sub', 'Светлая или тёмная тема'));
      const seg = el('div', 'seg3');
      ['light', 'dark'].forEach((t) => {
        const b = el('button', settings.theme === t ? 'on' : '', t === 'light' ? 'Светлая' : 'Тёмная');
        b.onclick = () => setTheme(t);
        seg.appendChild(b);
      });
      rowT.append(l1, seg); body.appendChild(rowT);
      const rowA = el('div', 'set-row');
      const l2 = el('div', null); l2.appendChild(el('div', 'lbl', 'Акцентный цвет')); l2.appendChild(el('div', 'sub', 'Для кнопок и выделения'));
      const arow = el('div', 'accent-row');
      ACCENTS.forEach((c) => {
        const d = el('div', 'accent-dot' + (settings.accent === c ? ' on' : ''));
        d.style.background = c;
        d.textContent = settings.accent === c ? '✓' : '';
        d.onclick = () => { settings.accent = c; saveSettings(); applySettings(); render(); setTheme(settings.theme); };
        arow.appendChild(d);
      });
      rowA.append(l2, arow); body.appendChild(rowA);
      const rowW = el('div', 'set-row');
      const l3 = el('div', null); l3.appendChild(el('div', 'lbl', 'Обои')); l3.appendChild(el('div', 'sub', 'Фон рабочего стола'));
      const wrow = el('div', 'cc-wallpapers');
      WALLPAPERS.forEach((wp) => {
        const s = el('div', 'cc-swatch' + (settings.wallpaper === wp.id ? ' active' : ''));
        s.style.background = wp.css; s.title = wp.label;
        s.onclick = () => { settings.wallpaper = wp.id; saveSettings(); applySettings(); render(); syncCC(); };
        wrow.appendChild(s);
      });
      rowW.append(l3, wrow); body.appendChild(rowW);
    } else if (setSec === 'vm') {
      // вкладка VM
      body.style.padding = '0';
      const tmp = el('div', 'set-body'); tmp.style.height = '100%'; tmp.style.padding = '20px 26px';
      body.appendChild(tmp);
      vmBuild({ content: tmp });
      const link = el('button', 'tbtn', 'Открыть как отдельное приложение');
      link.style.marginTop = '18px';
      link.onclick = () => openApp('vm', {});
      tmp.appendChild(link);
      return;
    } else {
      body.style.padding = '';
      body.appendChild(el('h2', 'set-h', 'Система'));
      const info = await kern('sys.info');
      const rowR = el('div', 'set-row');
      const l4 = el('div', null); l4.appendChild(el('div', 'lbl', 'Мой диск MultiOS')); l4.appendChild(el('div', 'sub', 'Файлы хранятся в реальной папке на вашем компьютере'));
      const oB = el('button', 'tbtn', 'Открыть папку');
      oB.onclick = async () => {
        if (window.pywebview && pywebview.api && pywebview.api.open_root_folder) return pywebview.api.open_root_folder();
        const r = await kern('fs.root'); toast('Папка: ' + (r.ok ? r.result.display : ''));
      };
      rowR.append(l4, oB); body.appendChild(rowR);
      const g = el('div', 'sys-grid');
      if (info && info.ok) {
        const s = info.result;
        g.append(el('span', null, '<b>Пользователь</b>'), el('span', null, esc(s.username + '@' + s.hostname)));
        g.append(el('span', null, '<b>ОС</b>'), el('span', null, esc(s.os_version + ' · ' + s.os)));
        g.append(el('span', null, '<b>Процессор</b>'), el('span', null, esc(s.cpu) + ` (${s.cpu_count} ядер)`));
        const memW = el('span'); memW.innerHTML = '<b>Память</b>';
        const memV = el('span');
        memV.innerHTML = `${fmtSize(s.mem_total - s.mem_avail)} / ${fmtSize(s.mem_total)}`;
        const mb = el('div', 'mem-bar'); const bi = el('i'); bi.style.width = s.mem_used_percent + '%'; mb.appendChild(bi);
        const memBody = el('span', null); memBody.appendChild(memV); memBody.appendChild(mb);
        g.append(memW, memBody);
      } else {
        g.appendChild(el('span', null, '<b>Ядро</b>'));
        g.appendChild(el('span', null, esc(info && info.error ? info.error : 'нет данных')));
      }
      body.appendChild(g);
      const rowVer = el('div', 'set-row');
      const lv = el('div', null); lv.appendChild(el('div', 'lbl', 'О MultiOS')); lv.appendChild(el('div', 'sub', 'Python + Rust · веб-интерфейс'));
      const aboutB = el('button', 'tbtn', 'Подробнее');
      aboutB.onclick = showAbout;
      rowVer.append(lv, aboutB); body.appendChild(rowVer);
      const rowVM = el('div', 'set-row');
      const lvm = el('div', null); lvm.appendChild(el('div', 'lbl', 'Виртуальная машина')); lvm.appendChild(el('div', 'sub', 'WSL, инструменты разработчика, готовность к Linux'));
      const vmB = el('button', 'tbtn', 'Открыть');
      vmB.onclick = () => openApp('vm', {});
      rowVM.append(lvm, vmB); body.appendChild(rowVM);
      const rowAcc = el('div', 'set-row');
      const lacc = el('div', null); lacc.appendChild(el('div', 'lbl', 'Аккаунт')); lacc.appendChild(el('div', 'sub', getAccount() ? getAccount().phone : 'Не выполнен вход'));
      const accB = el('button', 'tbtn', 'Управлять');
      accB.onclick = () => openApp('signin', {});
      rowAcc.append(lacc, accB); body.appendChild(rowAcc);
    }
  }
  w.app.render = (win) => { if (win && win.setBodyEl && win.appId === 'settings') render(); };
  w.setBodyEl = body;
  render();
}
function setRender(w) { if (w && w.app && w.app.render) w.app.render(w); }
function openAppSettings() { openApp('settings', {}); }

/* ---- Значки рабочего стола ---- */
function renderDesktopIcons() {
  const box = $('#desktop-icons');
  box.innerHTML = '';
  if (!settings.desktopIcons) return;
  const mk = (label, path, ic, top) => {
    const d = el('div', 'ds-icon');
    d.style.top = top + 'px'; d.style.right = '14px';
    const v = el('div', 'ds-view'); v.innerHTML = ic;
    d.appendChild(v);
    d.appendChild(el('div', 'ds-label', esc(label)));
    d.addEventListener('dblclick', (e) => { e.stopPropagation(); openApp('finder', { path }); });
    d.addEventListener('click', (e) => { e.stopPropagation(); box.querySelectorAll('.ds-icon').forEach(x => x.classList.remove('selected')); d.classList.add('selected'); });
    d.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); showContext(e, [{ label: 'Открыть', action: () => openApp('finder', { path }) }, { sep: true }, { label: 'Сменить фон', action: () => openApp('settings') }]); });
    box.appendChild(d);
  };
  mk('Документы', '/Документы', iconFolder, 46);
  mk('Картинки', '/Картинки', iconFolder, 130);
}

/* ---- Горячие клавиши и API окна ---- */
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === ' ' || e.key.toLowerCase() === 'k')) { e.preventDefault(); openSpotlight(); return; }
  calcKeydown(e);
  if (e.key === 'Escape') { closeAllPopups(); }
});

/* ---- Инициализация ---- */
function whenKernReady(cb) {
  if (window.pywebview && window.pywebview.api) { cb(); return; }
  let done = false;
  const once = () => { if (!done) { done = true; cb(); } };
  window.addEventListener('pywebviewready', once);
  setTimeout(once, 1200);
}
function boot() {
  const fill = $('.boot-bar-fill');
  let p = 0;
  const iv = setInterval(() => {
    p += Math.random() * 20 + 9;
    if (p >= 100) { p = 100; clearInterval(iv); setTimeout(afterBoot, 220); }
    fill.style.width = p + '%';
  }, 110);
}
function afterBoot() {
  setTimeout(() => { const b = $('#boot'); b.classList.add('fade'); setTimeout(() => b.remove(), 650); }, 260);
  whenKernReady(async () => { await kern('fs.seed', { path: '' }); });
  if (!getAccount()) showSignup();
  renderAccountUI(getAccount());
}
document.addEventListener('DOMContentLoaded', () => {
  applySettings();
  initMenubar();
  initControlCenter();
  initSpotlight();
  renderDock();
  renderDesktopIcons();
  tickClock();
  setInterval(tickClock, 1000);
  $('#dock').addEventListener('mousemove', dockMagnify);
  $('#dock').addEventListener('mouseleave', resetDock);
  window.apiHook = {
    win_close: () => { if (window.pywebview && pywebview.api && pywebview.api.win_close) pywebview.api.win_close(); },
    win_minimize: () => { if (window.pywebview && pywebview.api && pywebview.api.win_minimize) pywebview.api.win_minimize(); },
    win_toggle_max: () => { if (window.pywebview && pywebview.api && pywebview.api.win_toggle_max) pywebview.api.win_toggle_max(); }
  };
  boot();
});