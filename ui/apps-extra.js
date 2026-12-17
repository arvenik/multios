'use strict';

/* ============ Дополнительные приложения MultiOS: разработка и перенос с iPhone ============ */

/* ---- Мини-IDE (Code) ---- */
function codeBuild(w) {
  w.state = { files: [], open: null };
  const root = el('div'); root.style.cssText = 'display:flex;flex-direction:column;height:100%;';
  const tb = el('div', 'app-toolbar');
  const bNew = el('button', 'tbtn', '＋ Файл');
  const bRun = el('button', 'tbtn', '▶ Открыть в VS Code');
  const bTerm = el('button', 'tbtn', '💻 Терминал');
  const pathLbl = el('span', 'tool-title');
  pathLbl.style.marginLeft = 'auto';
  tb.append(bNew, bRun, bTerm, pathLbl);
  const split = el('div'); split.style.cssText = 'display:flex;flex:1;min-height:0;';
  const list = el('div', 'notes-list');
  const editor = el('div'); editor.style.cssText = 'flex:1;display:flex;flex-direction:column;min-width:0;';
  const nameIn = el('input', 'notes-title'); nameIn.placeholder = 'Имя файла (например app.py)';
  const area = el('textarea', 'te-area'); area.spellcheck = false;
  area.style.flex = '1'; area.style.width = '100%';
  editor.append(nameIn, area);
  split.append(list, editor);
  root.append(tb, split);
  w.content.appendChild(root);
  w.content.style.display = 'flex'; w.content.style.flexDirection = 'column';
  function curDir() { return w.state.dir || '/Документы'; }
  async function loadList() {
    list.innerHTML = '';
    const r = await kern('fs.list', { path: curDir() });
    if (!r.ok) { list.appendChild(el('div', 'empty-hint', 'Нет доступа к папке')); return; }
    w.state.files = r.result.items.filter(f => !f.is_dir);
    list.appendChild(el('div', 'sb-lbl', 'Файлы · ' + curDir()));
    w.state.files.forEach((f) => {
      const it = el('div', 'sb-item' + (w.state.open === f.path ? ' on' : ''));
      it.appendChild(el('span', 'ic', '📄'));
      it.appendChild(el('span', null, esc(f.name)));
      it.onclick = () => openFile(f.path, f.name);
      list.appendChild(it);
    });
    if (!w.state.files.length) list.appendChild(el('div', 'empty-hint', 'Папка пуста'));
  }
  async function openFile(path, name) {
    const r = await kern('fs.read', { path });
    if (!r.ok) { toast(r.error || 'Не удалось открыть'); return; }
    w.state.open = path;
    nameIn.value = name || baseName(path);
    area.value = r.result.content;
    pathLbl.textContent = path;
    loadList();
  }
  async function save() {
    const name = nameIn.value.trim();
    if (!name) { toast('Укажите имя файла'); return; }
    const path = joinPath(curDir(), name);
    const r = await kern('fs.write', { path, content: area.value });
    if (r.ok) { w.state.open = path; pathLbl.textContent = path; toast('Сохранено: ' + name); loadList(); }
    else toast(r.error || 'Ошибка');
  }
  bNew.onclick = () => { w.state.open = null; nameIn.value = ''; area.value = ''; pathLbl.textContent = 'новый файл'; loadList(); area.focus(); };
  bRun.onclick = async () => {
    await save();
    const r = window.pywebview && pywebview.api && pywebview.api.open_ide ? await pywebview.api.open_ide(w.state.open || curDir()) : null;
    toast(r && r.ok ? 'Открыто в VS Code' : 'VS Code не найдена');
  };
  bTerm.onclick = () => openTerminalHere(curDir());
  area.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } });
  w.fn = { save, loadList, openFile };
  loadList();
}
APPS.code = { id: 'code', label: 'Code', width: 760, height: 480, build: codeBuild };

/* ---- Терминал разработчика переиспользует терм из app.js через openTerminalHere ---- */

/* ---- Перенос данных с iPhone ---- */
const IPHONE_DEMO = {
  contacts: ['Анна Петрова +7 900 111-22-33', 'Иван Соколов +7 900 222-33-44', 'Мария Кузнецова +7 900 333-44-55', 'Олег Смирнов +7 900 444-55-66'],
  photos: ['IMG_2041.HEIC', 'IMG_2042.HEIC', 'IMG_2043.HEIC', 'IMG_2044.HEIC', 'IMG_2045.HEIC', 'IMG_2046.HEIC'],
  notes: ['Список покупок\n— молоко\n— хлеб', 'Идеи: сделать ОС похожую на macOS', 'Встреча в 18:00'],
  reminders: ['Позвонить маме', 'Забрать посылку', 'Оплатить интернет']
};
function iphoneBuild(w) {
  const st = { contacts: true, photos: true, notes: true, reminders: true, customText: '', customName: '', done: false };
  const root = el('div'); root.style.cssText = 'display:flex;flex-direction:column;height:100%;';
  const body = el('div'); body.style.cssText = 'flex:1;overflow:auto;padding:24px 28px;';
  root.appendChild(body);
  w.content.appendChild(root);
  w.content.style.display = 'flex'; w.content.style.flexDirection = 'column';
  function row(label, sub, key) {
    const r = el('div', 'set-row');
    const l = el('div', null);
    l.appendChild(el('div', 'lbl', label));
    l.appendChild(el('div', 'sub', sub));
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = st[key];
    cb.style.width = '18px'; cb.style.height = '18px';
    cb.onchange = () => { st[key] = cb.checked; };
    r.append(l, cb);
    return r;
  }
  function render() {
    body.innerHTML = '';
    body.appendChild(el('h2', 'set-h', 'Перенос данных с iPhone'));
    body.appendChild(el('div', 'sub', 'Здесь можно перенести контакты, фото, заметки и напоминания. Если iPhone нет — просто нажмите «Продолжить», это необязательно. В демо-режиме используется тестовый набор данных, при наличии выгрузки из iTunes/iCloud можно загрузить свой файл.'));
    ['contacts', 'photos', 'notes', 'reminders'].forEach((k) => {
      const meta = { contacts: ['Контакты', IPHONE_DEMO.contacts.length + ' контактов'], photos: ['Фотографии', IPHONE_DEMO.photos.length + ' снимков'], notes: ['Заметки', IPHONE_DEMO.notes.length + ' заметок'], reminders: ['Напоминания', IPHONE_DEMO.reminders.length + ' напоминаний'] }[k];
      body.appendChild(row(meta[0], meta[1] + ' · тестовый набор', k));
    });
    body.appendChild(el('div', 'set-row', '<div class="lbl">Свои данные (выгрузка из iTunes/iCloud)</div>'));
    const nameIn = el('input', 'dlg-msg'); nameIn.placeholder = 'Имя (необязательно)'; nameIn.value = st.customName;
    nameIn.oninput = () => { st.customName = nameIn.value; };
    const ta = el('textarea', 'te-area'); ta.style.height = '90px'; ta.style.width = '100%'; ta.style.border = '1px solid var(--border)'; ta.style.borderRadius = '8px'; ta.style.marginTop = '8px';
    ta.placeholder = 'Вставьте сюда содержимое выгрузки (CSV, JSON или текст) — оно сохранится в файл переноса';
    ta.value = st.customText;
    ta.oninput = () => { st.customText = ta.value; };
    const box = el('div'); box.append(nameIn, ta); body.appendChild(box);
    const btns = el('div', 'dlg-btns'); btns.style.paddingLeft = '0';
    const skip = el('button', 'mac-btn', 'Продолжить без переноса');
    skip.onclick = () => finish(false);
    const go = el('button', 'mac-btn primary', 'Перенести выбранное');
    go.onclick = () => finish(true);
    btns.append(skip, go); body.appendChild(btns);
  }
  async function finish(doTransfer) {
    if (!doTransfer) { toast('Перенос пропущен'); return; }
    const files = [];
    if (st.contacts) files.push({ name: 'Контакты.txt', content: IPHONE_DEMO.contacts.join('\n') + '\n' });
    if (st.photos) files.push({ name: 'Фотографии.txt', content: IPHONE_DEMO.photos.join('\n') + '\n' });
    if (st.notes) files.push({ name: 'Заметки.txt', content: IPHONE_DEMO.notes.map(n => '---\n' + n).join('\n') + '\n' });
    if (st.reminders) files.push({ name: 'Напоминания.txt', content: IPHONE_DEMO.reminders.join('\n') + '\n' });
    for (const f of files) await kern('fs.write', { path: joinPath('/Документы/Перенос с iPhone', f.name), content: f.content });
    if (st.customText.trim()) await kern('fs.write', { path: joinPath('/Документы/Перенос с iPhone', (st.customName.trim() || 'мои данные') + '.txt'), content: st.customText });
    toast(files.length ? 'Данные перенесены в Документы/Перенос с iPhone' : 'Нечего переносить');
    WM.closeWin(w);
  }
  w.fn = { finish };
  render();
}
APPS.iphone = { id: 'iphone', label: 'Перенос с iPhone', width: 640, height: 520, build: iphoneBuild };

/* Регистрация приложений в доке */
(function extendDock() {
  if (typeof DOCK_APPS !== 'undefined') {
    if (!DOCK_APPS.includes('code')) DOCK_APPS.splice(DOCK_APPS.indexOf('settings'), 0, 'code');
    if (!DOCK_APPS.includes('iphone')) DOCK_APPS.splice(DOCK_APPS.indexOf('settings'), 0, 'iphone');
  }
  const iconCodeExt = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#1e1e1e"/><path d="M20 20 L8 32 L20 44" fill="none" stroke="#4fc1ff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M40 20 L52 32 L40 44" fill="none" stroke="#4fc1ff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><line x1="36" y1="17" x2="28" y2="47" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>`;
  const iconIphone = `<svg viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#f2f2f7"/><rect x="20" y="8" width="24" height="48" rx="6" fill="#1c1c1e"/><rect x="22" y="13" width="20" height="36" rx="2" fill="#2c2c2e"/><circle cx="32" cy="52" r="2" fill="#fff"/><text x="32" y="30" text-anchor="middle" font-size="18" fill="#fff"></text><path d="M26 30 h12 M26 35 h12 M26 40 h8" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  if (typeof iconHtml === 'function') {
    const orig = iconHtml;
    window.iconHtml = function (appId) {
      if (appId === 'code') return iconCodeExt;
      if (appId === 'iphone') return iconIphone;
      return orig(appId);
    };
  }
  if (typeof renderDock === 'function') renderDock();
})();

/* Поиск приложений (Spotlight) автоматически подхватит новые APPS, т.к. он читает объект APPS в рантайме */