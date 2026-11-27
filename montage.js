// Монтаж в браузере: ffmpeg.wasm режет исходник, на нужных секундах встаёт стоп-кадр
// с баннером и его звуком, потом всё склеивается. Исходник и баннер не копируются
// в память wasm — монтируются как файлы (WORKERFS), иначе iPhone не вытянет большой ролик.
import { outputs } from './plan.js';

const W = 720, H = 1280, FPS = 30;
const ENC = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27', '-pix_fmt', 'yuv420p', '-r', String(FPS),
  '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k'];

let ffmpeg = null;
let logTail = [];

async function engine(onLog) {
  if (ffmpeg) return ffmpeg;
  const { FFmpeg } = FFmpegWASM;
  ffmpeg = new FFmpeg();
  ffmpeg.on('log', ({ message }) => { logTail.push(message); if (logTail.length > 60) logTail.shift(); onLog?.(message); });
  // Адреса — полные: воркер разбирает относительные от своей папки vendor/, а не от страницы.
  const abs = (name) => new URL(name, document.baseURI).href;
  await ffmpeg.load({ coreURL: abs('vendor/ffmpeg-core.js'), wasmURL: abs('vendor/ffmpeg-core.wasm') });
  return ffmpeg;
}

// Вертикальное — вписать; горизонтальное — размытый фон и видео по центру.
function frameFilter(landscape) {
  if (!landscape) {
    return `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${FPS}`;
  }
  return `split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:2[bg];` +
    `[b]scale=${W}:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=${FPS}`;
}

async function run(ff, args) {
  logTail = [];
  const code = await ff.exec(args);
  if (code !== 0) throw new Error(`ffmpeg завершился с кодом ${code}:\n${logTail.slice(-6).join('\n')}`);
}

async function hasAudio(ff, path) {
  logTail = [];
  await ff.exec(['-hide_banner', '-i', path, '-t', '0.1', '-f', 'null', '-']);
  return logTail.some((line) => /Stream #.*Audio:/.test(line));
}

async function mountOne(ff, dir, file) {
  await ff.createDir(dir).catch(() => {});
  await ff.mount('WORKERFS', { files: [file] }, dir);
  return `${dir}/${file.name}`;
}

/**
 * @param {File} source  исходный ролик
 * @param {File} banner  выбранный баннер
 * @param {{duration:number,width:number,height:number}} info  размеры исходника
 * @param {{mode:'whole'|'parts', bannerDuration:number}} options
 * @param {(state:{text:string, done:number, total:number})=>void} progress
 * @returns {Promise<{name:string, blob:Blob}[]>}
 */
export async function montage(source, banner, info, options, progress = () => {}) {
  const ff = await engine();
  const src = await mountOne(ff, '/src', source);
  const ban = await mountOne(ff, '/ban', banner);
  const srcAudio = await hasAudio(ff, src);
  const banAudio = await hasAudio(ff, ban);
  const vf = frameFilter(info.width > info.height);
  const plan = outputs(info.duration, options.mode);
  const total = plan.reduce((sum, part) => sum + part.segments.length, 0);
  const results = [];
  let done = 0;

  // Звук: нет в исходнике — тишина, чтобы все куски были одинаковые и склеились без перекодирования.
  const silent = ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'];

  for (const [index, part] of plan.entries()) {
    const files = [];
    for (const [n, seg] of part.segments.entries()) {
      const out = `s${index}_${n}.mp4`;
      progress({ text: `${part.name}: ${seg.kind === 'banner' ? 'баннер' : 'кусок'} ${n + 1}/${part.segments.length}`, done, total });
      if (seg.kind === 'play') {
        const span = String(seg.to - seg.from);
        const args = ['-ss', String(seg.from), '-t', span, '-i', src];
        if (!srcAudio) args.push(...silent);
        args.push('-vf', vf, '-map', '0:v:0', '-map', srcAudio ? '0:a:0' : '1:a:0', '-t', span, ...ENC, '-y', out);
        await run(ff, args);
      } else {
        const still = `f${index}_${n}.png`;
        await run(ff, ['-ss', String(seg.at), '-i', src, '-frames:v', '1', '-vf', vf, '-y', still]);
        const span = String(options.bannerDuration);
        // Баннер встаёт на место видео: стоп-кадр виден полосками сверху и снизу, звук — баннера.
        const filter = `[1:v]scale=${W}:-2,setsar=1,fps=${FPS}[bn];[0:v][bn]overlay=0:(H-h)/2:shortest=1,format=yuv420p[v]`;
        const args = ['-loop', '1', '-framerate', String(FPS), '-t', span, '-i', still, '-i', ban];
        if (!banAudio) args.push(...silent);
        args.push('-filter_complex', filter, '-map', '[v]', '-map', banAudio ? '1:a:0' : '2:a:0', '-t', span, ...ENC, '-y', out);
        await run(ff, args);
        await ff.deleteFile(still);
      }
      files.push(out);
      done += 1;
    }
    progress({ text: `${part.name}: склеиваю`, done, total });
    await ff.writeFile(`list${index}.txt`, files.map((f) => `file '${f}'`).join('\n'));
    const name = `out${index}.mp4`;
    await run(ff, ['-f', 'concat', '-safe', '0', '-i', `list${index}.txt`, '-c', 'copy', '-movflags', '+faststart', '-y', name]);
    const data = await ff.readFile(name);
    results.push({ name: plan.length > 1 ? `${part.name}.mp4` : 'ролик.mp4', blob: new Blob([data.buffer], { type: 'video/mp4' }) });
    for (const f of [...files, `list${index}.txt`, name]) await ff.deleteFile(f).catch(() => {});
  }
  await ff.unmount('/src');
  await ff.unmount('/ban');
  progress({ text: 'Готово', done: total, total });
  return results;
}
