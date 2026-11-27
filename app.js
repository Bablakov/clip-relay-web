import { montage } from './montage.js';
import { saveBanner, listBanners, deleteBanner, getBanner } from './banners.js';

const $ = (id) => document.getElementById(id);
const state = { file: null, info: null };
const store = { get: (k) => localStorage.getItem('cr.' + k) || '', set: (k, v) => localStorage.setItem('cr.' + k, v) };

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');

// --- вкладки ---
for (const b of document.querySelectorAll('nav button')) {
  b.onclick = () => {
    document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('main section').forEach((s) => (s.hidden = s.id !== b.dataset.tab));
  };
}

// --- настройки ---
$('server').value = store.get('server');
$('token').value = store.get('token');
$('server').onchange = () => store.set('server', $('server').value.trim().replace(/\/$/, ''));
$('token').onchange = () => store.set('token', $('token').value.trim());
// Ссылка вида http://ПК:8765/?t=КЛЮЧ — открыть один раз, адрес и ключ запомнятся.
const query = new URLSearchParams(location.search);
if (query.get('t')) {
  store.set('token', query.get('t'));
  store.set('server', location.origin);
  history.replaceState(null, '', location.pathname);
  $('server').value = store.get('server');
  $('token').value = store.get('token');
}

// --- баннеры ---
async function refreshBanners() {
  const items = await listBanners();
  $('banner').innerHTML = items.length
    ? items.map((b) => `<option>${b.name}</option>`).join('')
    : '<option value="">— загрузите баннер во вкладке «Баннеры» —</option>';
  const last = store.get('banner');
  if (items.some((b) => b.name === last)) $('banner').value = last;
  $('bannerList').innerHTML = '';
  for (const b of items) {
    const li = document.createElement('li');
    li.innerHTML = `<span>${b.name}<br><small class="hint">${(b.size / 1048576).toFixed(1)} МБ</small></span>`;
    const del = document.createElement('button');
    del.textContent = 'Удалить';
    del.onclick = async () => {
      await deleteBanner(b.name);
      refreshBanners();
    };
    li.append(del);
    $('bannerList').append(li);
  }
  updateGo();
}
$('bannerFile').onchange = async (e) => {
  for (const f of e.target.files) await saveBanner(f);
  e.target.value = '';
  refreshBanners();
};
$('banner').onchange = () => store.set('banner', $('banner').value);

// --- исходник ---
function probe(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => {
      resolve({ duration: v.duration, width: v.videoWidth, height: v.videoHeight });
      URL.revokeObjectURL(v.src);
    };
    v.onerror = () => reject(new Error('Не удалось прочитать видео'));
    v.src = URL.createObjectURL(file);
  });
}

async function setSource(file) {
  state.file = file;
  state.info = null;
  updateGo();
  try {
    state.info = await probe(file);
    const i = state.info;
    const clock = `${Math.floor(i.duration / 60)}:${String(Math.floor(i.duration % 60)).padStart(2, '0')}`;
    $('info').textContent =
      `${file.name} · ${clock} · ${i.width}×${i.height}` +
      (i.width > i.height ? ' · горизонтальное — будет размытый фон' : '') +
      (i.duration < 10 ? '\nКороче 10 секунд — площадка не примет.' : '') +
      (i.duration > 600 ? '\nДольше 10 минут: на телефоне монтаж будет очень долгим.' : '');
  } catch (e) {
    $('info').textContent = e.message;
  }
  updateGo();
}
$('file').onchange = (e) => e.target.files[0] && setSource(e.target.files[0]);

$('fetch').onclick = async () => {
  const server = store.get('server');
  const url = $('url').value.trim();
  if (!server) return ($('status').textContent = 'Укажите адрес приложения на ПК во вкладке «Настройки».');
  if (!url) return;
  $('status').textContent = 'ПК скачивает ролик…';
  try {
    const res = await fetch(`${server}/api/fetch?url=${encodeURIComponent(url)}`, {
      headers: { 'X-Token': store.get('token') },
    });
    if (!res.ok) throw new Error((await res.text()) || res.status);
    const blob = await res.blob();
    await setSource(new File([blob], 'скачано.mp4', { type: 'video/mp4' }));
    $('status').textContent = 'Скачано.';
  } catch (e) {
    $('status').textContent = `Не вышло: ${e.message}`;
  }
};

function updateGo() {
  $('go').disabled = !(state.file && state.info && state.info.duration >= 10 && $('banner').value);
}

// --- монтаж ---
$('go').onclick = async () => {
  $('go').disabled = true;
  $('results').innerHTML = '';
  $('bar').hidden = false;
  try {
    const banner = await getBanner($('banner').value);
    const bannerInfo = await probe(banner);
    $('engine').textContent = 'ffmpeg: работает';
    const results = await montage(
      state.file,
      banner,
      state.info,
      { mode: $('mode').value, bannerDuration: bannerInfo.duration },
      ({ text, done, total }) => {
        $('status').textContent = text;
        $('bar').max = total;
        $('bar').value = done;
      },
    );
    for (const r of results) show(r);
  } catch (e) {
    console.error(e);
    $('status').textContent = `Ошибка: ${e.message}`;
  }
  $('bar').hidden = true;
  updateGo();
};

function show({ name, blob }) {
  const url = URL.createObjectURL(blob);
  const box = document.createElement('div');
  box.className = 'result';
  box.innerHTML = `<b>${name}</b> · ${(blob.size / 1048576).toFixed(1)} МБ<video src="${url}" controls playsinline></video><div class="row"></div>`;
  const row = box.querySelector('.row');
  const file = new File([blob], name, { type: 'video/mp4' });
  if (navigator.canShare?.({ files: [file] })) {
    const share = document.createElement('button');
    share.textContent = 'Поделиться / в Фото';
    share.onclick = () => navigator.share({ files: [file] }).catch(() => {});
    row.append(share);
  }
  const save = document.createElement('a');
  save.href = url;
  save.download = name;
  save.style.flex = 1;
  save.innerHTML = '<button>Скачать</button>';
  row.append(save);
  $('results').append(box);
}

refreshBanners();
