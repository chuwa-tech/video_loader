/* Reproductor nativo: el <video> de la página. Sirve para enlaces directos, HLS (con hls.js si el
   navegador no lo soporta) y para el plan B (flujo de server.py). */
import { v, auto, rnd } from '../dom.js';
import { state } from '../state.js';
import { log, say, layout } from '../ui.js';
import { loadScript } from '../util.js';
import { hooks } from '../hooks.js';
import { diagStream } from '../server-api.js';

let hls = null;   // instancia de hls.js activa

// Carga una URL en el <video>. Los .m3u8 usan hls.js si el navegador no los reproduce de forma nativa.
export async function attach(url) {
  if (hls) { hls.destroy(); hls = null }
  if (/\.m3u8(\?|$)/i.test(url) && !v.canPlayType('application/vnd.apple.mpegurl')) {
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/hls.js@1');
      if (window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls(); hls.loadSource(url); hls.attachMedia(v);
        hls.on(window.Hls.Events.ERROR, (ev, d) => {
          if (d.fatal) { log('Error HLS: ' + d.type + ' ' + d.details); v.dispatchEvent(new Event('error')) }
        });
        v.play().catch(() => {}); return;
      }
    } catch (e) { log('No se pudo cargar hls.js') }
  }
  v.src = url;
  v.play().catch(() => say('Pulsa ▶ para reproducir.'));
}

// Deja el <video> parado, vacío y oculto
function stop() {
  v.pause(); if (hls) { hls.destroy(); hls = null }
  v.removeAttribute('src'); v.load(); v.hidden = true;
}

export const nativePlayer = {
  play(item) {
    item._alts = (item.alts || []).slice();   // URLs alternativas que se prueban antes de dar error
    v.hidden = false; attach(item.url);
  },
  stop,
};

// Eventos del <video>. Se llama una sola vez desde main.js.
export function initNative() {
  v.addEventListener('ended', () => { if (auto.checked) hooks.next() });
  v.addEventListener('playing', () => { state.errs = 0; say('') });
  v.addEventListener('loadedmetadata', () => {
    const cur = state.cur;
    if (cur && v.videoWidth && v.videoHeight) { cur.vertical = v.videoHeight > v.videoWidth; layout(cur.vertical) }
    if (rnd.checked && isFinite(v.duration) && v.duration > 30) v.currentTime = Math.random() * v.duration * .8;
  });
  v.addEventListener('error', () => {
    // Al vaciar el <video> (removeAttribute('src') + load()) el navegador lanza un error que no es real
    if (!v.getAttribute('src') && !hls) return;
    const cur = state.cur;
    log('Error del vídeo: código ' + (v.error ? v.error.code : '?') + ' ' + (v.error && v.error.message || ''));
    if (cur && cur._srvUrl && !cur._diag) { cur._diag = true; diagStream(cur._srvUrl) }
    if (cur && cur._alts && cur._alts.length) { const u = cur._alts.shift(); log('Probando otra URL: ' + u); attach(u); return }
    hooks.fail(cur, 'No se pudo cargar «' + (cur && cur.title || 'vídeo').slice(0, 50) + '». Saltando…');
  });
}
