// Связь с ПК через телеграм: страница пишет в группу от второго бота, ПК отвечает в группе.
// Токен бота хранится только на этом телефоне. Bot API отдаёт CORS, поэтому работает прямо из браузера.

const API = 'https://api.telegram.org';
const FILE_LIMIT = 50 * 1024 * 1024; // больше бот отправить не может

export class Tg {
  constructor(token) {
    this.token = token;
    this.offset = 0;
    this.running = false;
    this.listeners = new Set();
    this.waiters = [];
  }

  async call(method, params = {}, form = null) {
    const url = `${API}/bot${this.token}/${method}`;
    const init = form
      ? { method: 'POST', body: form }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) };
    let res;
    try {
      res = await fetch(url, init);
    } catch {
      throw new Error('Нет интернета или телеграм недоступен');
    }
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error(data.description || `Ошибка ${res.status}`);
    return data.result;
  }

  me() { return this.call('getMe'); }

  send(chat, topic, text) {
    return this.call('sendMessage', { chat_id: chat, message_thread_id: topic || undefined, text });
  }

  // Видео и баннеры: бот отправляет до 50 МБ — больше человек присылает из самого телеграма.
  sendFile(chat, topic, file, caption, as = 'video') {
    if (file.size > FILE_LIMIT) {
      throw new Error(`Файл ${(file.size / 1048576).toFixed(0)} МБ: бот шлёт до 50 МБ. Отправьте его в телеграме самим.`);
    }
    const form = new FormData();
    form.append('chat_id', String(chat));
    if (topic) form.append('message_thread_id', String(topic));
    form.append('caption', caption);
    form.append(as === 'video' ? 'video' : 'document', file, file.name);
    return this.call(as === 'video' ? 'sendVideo' : 'sendDocument', {}, form);
  }

  // --- приём: длинный опрос, правки приходят отдельными обновлениями ---

  onMessage(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  start() {
    if (this.running) return;
    this.running = true;
    (async () => {
      while (this.running) {
        try {
          const updates = await this.call('getUpdates', {
            offset: this.offset, timeout: 25, allowed_updates: ['message', 'edited_message'],
          });
          for (const u of updates) {
            this.offset = u.update_id + 1;
            const message = u.message || u.edited_message;
            if (message) this.dispatch(message, Boolean(u.edited_message));
          }
        } catch (e) {
          this.listeners.forEach((fn) => fn(null, false, e));
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
    })();
  }

  stop() { this.running = false; }

  dispatch(message, edited) {
    for (const waiter of this.waiters) waiter.feed(message);
    this.listeners.forEach((fn) => fn(message, edited));
  }

  // Спросить ПК: отправить слово и дождаться ответа на него. ПК отвечает сообщением-ответом,
  // длинное — несколькими: после первого ждём ещё немного.
  async ask(chat, topic, text, { timeout = 25000 } = {}) {
    const sent = await this.send(chat, topic, text);
    return new Promise((resolve, reject) => {
      const parts = [];
      let quiet = null;
      const done = () => { this.waiters = this.waiters.filter((w) => w !== waiter); resolve(parts.join('\n')); };
      const waiter = {
        feed: (m) => {
          if (m.reply_to_message?.message_id !== sent.message_id || !m.text) return;
          parts.push(m.text);
          clearTimeout(quiet);
          quiet = setTimeout(done, 1500);
        },
      };
      this.waiters.push(waiter);
      setTimeout(() => {
        if (parts.length) return;
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error('ПК не ответил: он выключен или у него нет связи с телеграмом'));
      }, timeout);
    });
  }
}

// Код подключения из темы «Телефон»: группа и номера тем (секретов в нём нет).
export function decodeCode(code) {
  const clean = code.trim().replace(/[\s`]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data.chat || !data.topics) throw new Error('Это не код подключения');
  return data;
}

// Ссылка на сообщение группы — открыть ролик в самом телеграме.
export function messageLink(chat, topic, id) {
  const short = String(chat).replace(/^-100/, '');
  return `https://t.me/c/${short}/${topic ? topic + '/' : ''}${id}`;
}
