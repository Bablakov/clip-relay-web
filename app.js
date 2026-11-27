// Пульт Clip Relay на телефоне. Всё идёт через телеграм: страница шлёт в группу то же, что человек,
// а ПК отвечает в группе. Ни адреса, ни ключа, ни общей сети с ПК не нужно.
import { Tg, decodeCode, messageLink } from './tg.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const store = {
  get: (k) => localStorage.getItem('cr.' + k) || '',
  set: (k, v) => localStorage.setItem('cr.' + k, v),
  del: (k) => localStorage.removeItem('cr.' + k),
};

let tg = null;
let link = null; // {chat, title, topics:{control, orders, cut, phone}}

function say(text, bad = false) {
  const n = $('notice');
  n.textContent = text;
  n.hidden = !text;
  n.classList.toggle('bad', bad);
  clearTimeout(say.timer);
  if (text) say.timer = setTimeout(() => (n.hidden = true), 7000);
}
const guard = (fn) => async (...a) => {
  try { await fn(...a); } catch (e) { say(e.message, true); }
};
const need = () => { if (!tg) { show('connect'); throw new Error('Сначала подключите телефон к группе'); } };

// --- вкладки ---
let tab = 'make';
function show(name) {
  tab = name;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('main section').forEach((s) => (s.hidden = s.id !== name));
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => show(b.dataset.tab)));

// --- подключение ---
async function connect(token, code) {
  const data = decodeCode(code);
  const next = new Tg(token.trim());
  const me = await next.me();
  tg?.stop();
  tg = next;
  link = data;
  store.set('token', token.trim());
  store.set('code', code.trim());
  tg.onMessage(onFeed);
  tg.start();
  $('conn').textContent = `@${me.username} · ${data.title || 'группа'}`;
  $('conn').className = 'ok';
  $('connectState').textContent = `Подключено: бот @${me.username}, группа «${data.title || data.chat}».`;
  loadBanners().catch(() => {});
  return me;
}
$('connectBtn').onclick = guard(async () => {
  await connect($('token').value, $('code').value);
  $('token').value = '';
  $('code').value = '';
  say('Подключено');
  show('make');
});
$('disconnectBtn').onclick = () => {
  tg?.stop();
  tg = link = null;
  store.del('token');
  store.del('code');
  $('conn').textContent = 'не подключено';
  $('conn').className = 'bad';
  $('connectState').textContent = 'Отключено, токен стёрт с телефона.';
};

// --- отправка ---
const topic = (name) => link.topics[name];
// Выбор страницы — окончательный: «Авто» тоже словом, иначе бот в группе переспросит кнопками.
const bannerWord = () => `баннер:${$('banner').value && $('banner').value !== 'auto' ? $('banner').value : 'авто'}`;
const orderText = (url) => `${url} ${bannerWord()}`;

const orderUrl = (slice) => guard(async () => {
  need();
  const url = $('url').value.trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('Вставьте ссылку на ролик');
  await tg.send(link.chat, topic(slice ? 'cut' : 'orders'), orderText(url));
  $('url').value = '';
  say(slice ? 'Нарезка отправлена на ПК' : 'Заказ отправлен на ПК — ролик придёт в группу');
  show('feed');
});
$('orderUrl').onclick = orderUrl(false);
$('sliceUrl').onclick = orderUrl(true);

$('file').onchange = () => { $('orderFile').disabled = $('sliceFile').disabled = !$('file').files[0]; };
const orderFile = (slice) => guard(async () => {
  need();
  const file = $('file').files[0];
  if (!file) return;
  const caption = bannerWord();
  say('Отправляю в группу…');
  await tg.sendFile(link.chat, topic(slice ? 'cut' : 'orders'), file, caption);
  $('file').value = '';
  $('orderFile').disabled = $('sliceFile').disabled = true;
  say('Видео ушло в группу, ПК монтирует');
  show('feed');
});
$('orderFile').onclick = orderFile(false);
$('sliceFile').onclick = orderFile(true);

// Короткая команда в «Управление» без ожидания ответа — ответ придёт в ленту.
const command = (text, {wait = false, target = 'control'} = {}) => async () => {
  need();
  if (wait) return tg.ask(link.chat, topic(target), text);
  await tg.send(link.chat, topic(target), text);
};

// --- баннеры ---
async function loadBanners() {
  need();
  const text = (await tg.ask(link.chat, topic('control'), 'баннеры')).replace(/^ℹ️\s*/gm, '');
  $('bannerText').textContent = text;
  const names = [...text.matchAll(/^• (.+?)(?: — [^(]*)? \(/gm)].map((m) => m[1]);
  const keep = $('banner').value || store.get('banner');
  $('banner').innerHTML = ['auto', ...names].map((n) => `<option value="${esc(n)}">${n === 'auto' ? 'Авто — по теме ролика' : esc(n)}</option>`).join('');
  if ([...$('banner').options].some((o) => o.value === keep)) $('banner').value = keep;
}
$('banner').onchange = () => store.set('banner', $('banner').value);
$('bannerReload').onclick = guard(loadBanners);
const bannerReady = () => ($('bannerSend').disabled = !($('bannerFile').files[0]));
$('bannerFile').onchange = () => {
  bannerReady();
  if (!$('bannerName').value) $('bannerName').value = $('bannerFile').files[0]?.name.replace(/\.[^.]+$/, '') || '';
};
$('bannerSend').onclick = guard(async () => {
  need();
  const file = $('bannerFile').files[0];
  const name = $('bannerName').value.trim();
  if (!file || !name) throw new Error('Нужны имя и видео');
  say('Отправляю баннер на ПК…');
  await tg.sendFile(link.chat, topic('phone'), file, `баннер ${name}`, 'document');
  $('bannerFile').value = '';
  $('bannerName').value = '';
  bannerReady();
  say('Баннер отправлен — ПК сохранит его в библиотеку');
  setTimeout(() => loadBanners().catch(() => {}), 6000);
});

// --- каналы ---
const handle = () => $('channel').value.trim();
const withChannel = (word, done) => guard(async () => {
  if (!handle()) throw new Error('Впишите канал');
  await command(`${word} ${handle()}`)();
  $('channel').value = '';
  say(done);
  show('feed');
});
$('channelAdd').onclick = withChannel('добавь', 'Отправлено: ПК начнёт следить');
$('channelRemove').onclick = withChannel('убери', 'Отправлено: ПК уберёт канал');
$('channelCheck').onclick = withChannel('проверь', 'Проверка началась — итог придёт в ленту');
$('findBtn').onclick = guard(async () => {
  await command(`найди ${Number($('findCount').value) || ''}`.trim())();
  say('Ищу — ролики придут в группу');
  show('feed');
});
$('channelsReload').onclick = guard(async () => { $('channelsText').textContent = await command('каналы', { wait: true })(); });

// --- пульт ---
$('statusBtn').onclick = guard(async () => { $('statusText').textContent = await command('статус', { wait: true })(); });
document.querySelectorAll('[data-cmd]').forEach((b) => (b.onclick = guard(async () => {
  const answer = await command(b.dataset.cmd, { wait: true })();
  say(answer.replace(/^ℹ️\s*/, ''));
})));
$('normSave').onclick = guard(async () => {
  const n = Number($('norm').value);
  if (!n) throw new Error('Впишите число');
  say((await command(`норма ${n}`, { wait: true })()).replace(/^ℹ️\s*/, ''));
});
$('summaryBtn').onclick = guard(async () => { await command('сводка')(); say('Сводка придёт в ленту'); show('feed'); });
$('stopAll').onclick = guard(async () => { say((await command('стоп', { wait: true })()).replace(/^🛑\s*/, '')); });

// --- настройки: загружаются с ПК, поэтому совпадают с окном ---
let settings = [];
$('settingsLoad').onclick = guard(async () => {
  const text = await command('настройки', { wait: true })();
  settings = text.split('\n').map((line) => {
    const m = line.replace(/^ℹ️\s*/, '').match(/^(\w+) — (.+?): (.*?)(?: \[(.+)\])?$/);
    if (!m) return null;
    const [, key, label, value, options] = m;
    const type = value === 'вкл' || value === 'выкл' ? 'bool' : options ? 'options' : /^-?\d+([.,]\d+)?$/.test(value) ? 'number' : 'text';
    return { key, label, value, type, options: options?.split('/') };
  }).filter(Boolean);
  const box = $('settingsForm');
  box.innerHTML = '';
  for (const s of settings) {
    const l = document.createElement('label');
    l.className = s.type === 'bool' ? 'check' : '';
    if (s.type === 'bool') l.innerHTML = `<input type="checkbox" data-key="${s.key}" ${s.value === 'вкл' ? 'checked' : ''}> ${esc(s.label)}`;
    else if (s.type === 'options') l.innerHTML = `${esc(s.label)}<select data-key="${s.key}">${s.options.map((o) => `<option ${o === s.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else l.innerHTML = `${esc(s.label)}<input data-key="${s.key}" type="${s.type === 'number' ? 'text' : 'text'}" inputmode="${s.type === 'number' ? 'decimal' : 'text'}" value="${esc(s.value)}">`;
    box.append(l);
  }
  $('settingsSave').hidden = !settings.length;
});
$('settingsSave').onclick = guard(async () => {
  let changed = 0;
  for (const s of settings) {
    const el = document.querySelector(`#settingsForm [data-key="${s.key}"]`);
    const value = s.type === 'bool' ? (el.checked ? 'вкл' : 'выкл') : el.value.trim();
    if (value === s.value) continue;
    const answer = await command(`настройка ${s.key} ${value}`, { wait: true })();
    changed += 1;
    if (/нужно|допустимо|нет/i.test(answer)) say(answer.replace(/^ℹ️\s*/, ''), true);
  }
  say(changed ? `Отправлено изменений: ${changed}` : 'Менять нечего');
  if (changed) $('settingsLoad').click();
});

// --- лента: то, что приложение пишет в группе ---
const feed = new Map();
function onFeed(message, edited, error) {
  if (error) { $('conn').textContent = 'нет связи с телеграмом'; $('conn').className = 'bad'; return; }
  if (!link || message.chat?.id !== link.chat) return;
  const thread = message.message_thread_id;
  const names = Object.entries(link.topics).find(([, id]) => id === thread)?.[0];
  if (!names) return;
  const media = message.video || message.document || message.animation;
  feed.set(message.message_id, {
    id: message.message_id,
    topic: names,
    from: message.from?.is_bot ? 'я' : message.from?.first_name || '',
    text: message.text || message.caption || '',
    media: media ? { size: media.file_size, name: media.file_name || '' } : null,
    thread,
  });
  while (feed.size > 80) feed.delete(feed.keys().next().value);
  renderFeed();
}
const TOPIC_NAME = { control: 'Управление', orders: 'Монтаж', cut: 'Нарезка', phone: 'Телефон' };
function renderFeed() {
  const box = $('feedList');
  box.innerHTML = '';
  for (const item of [...feed.values()].reverse()) {
    const el = document.createElement('div');
    el.className = 'card feed';
    const media = item.media
      ? `<div><a href="${messageLink(link.chat, item.thread, item.id)}">🎬 Открыть в телеграме${item.media.size ? ` · ${(item.media.size / 1048576).toFixed(0)} МБ` : ''}</a></div>`
      : '';
    el.innerHTML = `<small class="hint">${TOPIC_NAME[item.topic] || item.topic} · ${esc(item.from)}</small><div>${esc(item.text).replace(/\n/g, '<br>')}</div>${media}`;
    box.append(el);
  }
}

// --- запуск: вернуться в группу, если подключали раньше ---
(async () => {
  const token = store.get('token');
  const code = store.get('code');
  if (!token || !code) { show('connect'); return; }
  try { await connect(token, code); } catch (e) { say(e.message, true); show('connect'); }
})();
