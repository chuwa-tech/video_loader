/* Despachador de reproducción: elige el reproductor según el tipo del elemento y apaga los demás. */
import { idle, titleEl, logBox, openLnk } from './dom.js';
import { state } from './state.js';
import { log, say, layout } from './ui.js';
import { nativePlayer } from './players/native.js';
import { youtubePlayer } from './players/youtube.js';
import { dailymotionPlayer } from './players/dailymotion.js';
import { embedPlayer } from './players/embed.js';
import { playViaServer } from './fallback.js';

// Tipo de elemento → reproductor. `srv` no tiene reproductor propio: pide el vídeo al servidor.
const serverPlayer = { play: item => playViaServer(item, item.page), stop() {} };
const BY_TYPE = {
  video: nativePlayer,
  yt: youtubePlayer, ytlist: youtubePlayer,
  dm: dailymotionPlayer,
  embed: embedPlayer,
  srv: serverPlayer,
};
const ALL = [nativePlayer, youtubePlayer, dailymotionPlayer, embedPlayer];

export function play(item) {
  state.cur = item; item.srvTried = false; item._srvUrl = null; item._diag = false;
  idle.hidden = true; titleEl.textContent = item.title || ''; say('');
  // En vídeos directos y Dailymotion el formato se conoce más tarde; mientras tanto se mantiene el actual
  if (!((item.type === 'video' || item.type === 'dm' || item.type === 'srv') && item.vertical === undefined)) layout(!!item.vertical);
  log('Reproducir [' + item.type + '] ' + (item.url || item.src || item.id || item.list || item.page || ''));
  if (item.type === 'embed') logBox.open = true;

  const chosen = BY_TYPE[item.type] || youtubePlayer;
  for (const p of ALL) if (p !== chosen) p.stop();
  chosen.play(item);

  if (item.type === 'embed') {
    openLnk.href = item.page || item.src.replace('/$/embed/', '/');
    openLnk.textContent = item.why ? 'Abrir en Odysee ↗' : 'Abrir en su web ↗';
    openLnk.hidden = false;
  } else if (item.type === 'dm') {
    openLnk.href = item.page; openLnk.textContent = 'Abrir en Dailymotion ↗'; openLnk.hidden = false;
  } else openLnk.hidden = true;
}
