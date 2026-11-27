// Библиотека баннеров: файлы лежат в IndexedDB на телефоне, загружаются один раз.
const DB = 'clip-relay', STORE = 'banners';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'name' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const tx = async (mode, fn) => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(result.result);
    t.onerror = () => reject(t.error);
  });
};

export const saveBanner = (file) => tx('readwrite', (s) => s.put({ name: file.name, blob: file, size: file.size, added: Date.now() }));
export const listBanners = () => tx('readonly', (s) => s.getAll());
export const deleteBanner = (name) => tx('readwrite', (s) => s.delete(name));
export async function getBanner(name) {
  const all = await listBanners();
  const item = all.find((b) => b.name === name);
  return item ? new File([item.blob], item.name, { type: item.blob.type || 'video/mp4' }) : null;
}
