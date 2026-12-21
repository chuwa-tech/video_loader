/* Dailymotion: SDK oficial (con aviso de fin, formato vertical y punto aleatorio) y, si no carga,
   el reproductor incrustado normal (sin paso automático). */
import { dmBox, emb, auto, rnd, titleEl, dmPidEl } from '../dom.js';
import { state } from '../state.js';
import { log, say, layout } from '../ui.js';
import { loadScript, niceErr } from '../util.js';
import { hooks } from '../hooks.js';

let dmLib = null, dmLibPid = null, dmPlayer = null;
const dmPid = () => (dmPidEl.value || '').trim().replace(/[^\w-]/g, '');

// Carga (una vez por ID de reproductor) el SDK y devuelve el objeto global `dailymotion`
function dmAPI() {
  const pid = dmPid();
  if (dmLib && dmLibPid === pid) return dmLib;
  dmLibPid = pid;
  const src = pid ? 'https://geo.dailymotion.com/libs/player/' + pid + '.js' : 'https://geo.dailymotion.com/libs/player.js';
  log('  Cargando SDK: ' + src);
  dmLib = loadScript(src)
    .then(() => { if (!window.dailymotion || !window.dailymotion.createPlayer) throw new Error('SDK no disponible'); return window.dailymotion })
    .catch(e => { dmLib = null; throw e });
  return dmLib;
}

// Título, relación de aspecto y duración (5 s de espera máxima)
async function dmInfo(id) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch('https://api.dailymotion.com/video/' + encodeURIComponent(id) + '?fields=title,aspect_ratio,duration', { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t) }
}

export function stopDM() {
  if (dmPlayer) { try { dmPlayer.pause() } catch (e) {} dmPlayer = null }
  dmBox.innerHTML = ''; dmBox.hidden = true;
}

async function playDM(item) {
  say('Cargando Dailymotion…');
  let info = null;
  try { info = await dmInfo(item.id); log('  Dailymotion: ratio ' + info.aspect_ratio + ', duración ' + info.duration + ' s') }
  catch (e) { log('  API de Dailymotion: ' + niceErr(e) + ' (no se podrá detectar el formato ni empezar en punto aleatorio)') }
  if (state.cur !== item) return;
  if (info) {
    if (info.title) { item.title = info.title; titleEl.textContent = info.title }
    if (info.aspect_ratio) { item.vertical = info.aspect_ratio < 1; layout(item.vertical) }
  }
  const start = (rnd.checked && info && info.duration > 30) ? Math.floor(Math.random() * info.duration * .8) : 0;
  dmBox.innerHTML = '<div id="dmp"></div>'; dmBox.hidden = false;
  try {
    const dm = await dmAPI();
    if (state.cur !== item) return;
    const opts = { video: item.id, referrerPolicy: 'strict-origin-when-cross-origin' };
    if (start) opts.params = { startTime: start };
    const p = await dm.createPlayer('dmp', opts);
    if (state.cur !== item) { try { p.pause() } catch (e) {} return }
    dmPlayer = p;
    const E = dm.events || {};
    if (E.VIDEO_END) p.on(E.VIDEO_END, () => { if (state.cur === item && auto.checked) hooks.next() });
    if (E.VIDEO_START) p.on(E.VIDEO_START, () => { if (state.cur === item) { state.errs = 0; say('') } });
    if (E.PLAYER_ERROR) p.on(E.PLAYER_ERROR, s => {
      if (state.cur !== item) return;
      let d = ''; try { d = JSON.stringify(s && (s.playerError || s)).slice(0, 200) } catch (x) {}
      log('Error de Dailymotion ' + d);
      hooks.fail(item, 'Este vídeo de Dailymotion no se puede reproducir aquí. Saltando…');
    });
    try { p.play() } catch (e) {}
    say('');
  } catch (e) {
    if (state.cur !== item) return;
    // Sin el SDK se usa el reproductor incrustado normal (sin paso automático)
    log('SDK de Dailymotion: ' + niceErr(e) + ' → reproductor incrustado');
    dmBox.innerHTML = ''; dmBox.hidden = true;
    emb.hidden = false;
    const pid = dmPid();
    emb.src = 'https://geo.dailymotion.com/player' + (pid ? '/' + pid : '') + '.html?video=' + encodeURIComponent(item.id) + '&autoplay=1';
    log('  Incrustado: ' + emb.src);
    say('Dailymotion incrustado: no avisa al terminar, usa «Aleatorio» para cambiar.');
  }
}

export const dailymotionPlayer = {
  play: playDM,
  stop: stopDM,
};
