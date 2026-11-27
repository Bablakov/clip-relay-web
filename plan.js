// План монтажа по правилам RubUP — та же арифметика, что в core/plan.py, но для браузера.
// Чистые функции: без ffmpeg и без DOM, проверяются в node (webapp/plan.test.mjs).

export const RULES = {
  minute: 60,      // баннер — раз в минуту
  bannerSecond: 30, // в середине минуты
  minTail: 10,     // хвост короче не берём
  minSource: 10,   // короче площадка не принимает
};

// Секунды исходника, на которых встаёт баннер, для куска [from, to).
export function bannerTimes(from, to, rules = RULES) {
  const length = to - from;
  if (length < rules.minSource) throw new Error(`Кусок ${length.toFixed(1)} с — короче ${rules.minSource} с`);
  if (length < rules.minute) return [from + length / 2];
  const times = [];
  for (let start = from; start < to - 0.5; start += rules.minute) {
    const piece = Math.min(rules.minute, to - start);
    // Полная минута — баннер на 30-й секунде; неполная — в середине, но не короче хвоста.
    if (piece >= rules.minute) times.push(start + rules.bannerSecond);
    else if (piece >= rules.minTail) times.push(start + piece / 2);
  }
  return times;
}

// Что играть и где ставить баннер: [{kind:'play', from, to} | {kind:'banner', at}].
export function segments(from, to, rules = RULES) {
  const result = [];
  let cursor = from;
  for (const at of bannerTimes(from, to, rules)) {
    if (at > cursor + 0.05) result.push({ kind: 'play', from: cursor, to: at });
    result.push({ kind: 'banner', at });
    cursor = at;
  }
  if (to > cursor + 0.05) result.push({ kind: 'play', from: cursor, to });
  return result;
}

// Выходные ролики: целиком — один, частями — по минуте, каждая со своим баннером.
export function outputs(duration, mode, rules = RULES) {
  if (mode !== 'parts') return [{ name: 'ролик', from: 0, to: duration, segments: segments(0, duration, rules) }];
  const parts = [];
  for (let from = 0; from < duration - 0.5; from += rules.minute) {
    const to = Math.min(duration, from + rules.minute);
    if (to - from < rules.minTail) continue;
    // Часть короче 10 с баннер не вмещает по правилам площадки — берём как есть.
    const body = to - from >= rules.minSource ? segments(from, to, rules) : [{ kind: 'play', from, to }];
    parts.push({ name: `часть ${parts.length + 1}`, from, to, segments: body });
  }
  return parts;
}

// Какую долю кадра займёт баннер, вписанный по ширине в кадр 720×1280.
export function coverage(bannerW, bannerH, frameW = 720, frameH = 1280) {
  return (frameW * (bannerH * frameW / bannerW)) / (frameW * frameH);
}
