/* Plan B: reproducir a través del servidor (yt-dlp + ffmpeg) cuando el navegador no puede con un enlace.
   Se activa con el botón 🛠, el prefijo srv:, o automáticamente cuando falla un reproductor (fail). */
import { v, viaSrv, dlBox, rnd, titleEl } from './dom.js';
import { state } from './state.js';
import { log, say, layout } from './ui.js';
import { niceErr } from './util.js';
import { hooks } from './hooks.js';
import { srvBase, resolveVideo, streamUrl } from './server-api.js';
import { attach } from './players/native.js';
import { youtubePlayer } from './players/youtube.js';
import { dailymotionPlayer } from './players/dailymotion.js';
import { embedPlayer } from './players/embed.js';

// Enlace web «original» de un elemento (el que se le puede mandar a yt-dlp)
export function pageOf(it) {
  return it ? (it.page || (it.type === 'yt' ? 'https://www.youtube.com/watch?v=' + it.id : it.url) || '') : '';
}

// Lo usan los fallos automáticos. Devuelve true si ha tomado el relevo (para no saltar al siguiente vídeo).
export function tryServer(it) {
  if (!it || it.srvTried || !viaSrv.checked) return false;
  if (!srvBase()) { log('Plan B no disponible: no hay servidor configurado (sección «Descargas»)'); return false }
  const page = pageOf(it);
  if (!/^https?:/i.test(page)) return false;
  log('Plan B: probando con el servidor → ' + page);
  playViaServer(it, page);
  return true;
}

export async function playViaServer(item, page, manual) {
  item.srvTried = true;
  const base = srvBase();
  if (!base) {
    log('Este vídeo necesita el servidor yt-dlp, pero no hay dirección configurada (sección «Descargas»)');
    dlBox.open = true; say('Este enlace necesita tu servidor yt-dlp: configúralo en «Descargas» y pulsa Guardar.', true); return;
  }
  say('Pidiendo el vídeo a tu servidor…');
  log('Pidiendo al servidor: ' + page);
  try {
    const d = await resolveVideo(page);
    if (state.cur !== item) return;
    log('  servidor: modo ' + d.mode + (d.height ? ' · ' + d.height + 'p' : '') + (d.duration ? ' · ' + d.duration + ' s' : ''));
    // Se apaga cualquier otro reproductor y se usa el <video> normal de la página
    youtubePlayer.stop(); dailymotionPlayer.stop(); embedPlayer.stop();
    if (d.title) { item.title = d.title; titleEl.textContent = d.title }
    item.page = page;
    if (typeof d.vertical === 'boolean') { item.vertical = d.vertical; layout(d.vertical) }
    // En modo ffmpeg ("mux") el flujo no admite saltos: el punto aleatorio lo calcula el servidor (aproximado)
    const t = (d.mode === 'mux' && rnd.checked && d.duration > 30) ? Math.floor(Math.random() * d.duration * .8) : 0;
    const url = streamUrl(d, t);
    item._alts = []; item._srvUrl = url;
    v.hidden = false; attach(url);
    say(d.mode === 'mux' ? 'Reproduciendo con tu servidor (ffmpeg): sin barra de saltos.' : '');
  } catch (e) {
    if (state.cur !== item) return;
    log('Servidor: ' + niceErr(e));
    if (manual) { say('El servidor no pudo con este vídeo: ' + niceErr(e).slice(0, 140), true); return }
    say('El servidor tampoco pudo con este vídeo (' + niceErr(e).slice(0, 100) + '). Saltando…', true);
    setTimeout(hooks.skip, 2000);
  }
}

// Fallo de un reproductor: primero plan B; si no, mensaje y salto al siguiente.
// noServer=true omite el plan B (p. ej. listas de YouTube).
export function fail(item, msg, delay = 1500, noServer = false) {
  if (!noServer && tryServer(item)) return true;
  say(msg, true);
  setTimeout(hooks.skip, delay);
  return false;
}
