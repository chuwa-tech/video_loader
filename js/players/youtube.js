/* YouTube (IFrame API): vídeos sueltos y listas. Las listas se expanden a sus vídeos para que el azar
   sea por vídeo. */
import { ytBox, auto, rnd, titleEl } from '../dom.js';
import { state } from '../state.js';
import { log, say, updCount } from '../ui.js';
import { shuffle } from '../util.js';
import { hooks } from '../hooks.js';

let yt = null, ytReady = null, pendingList = null, needSeek = false;

// Carga la API una sola vez y crea el reproductor dentro de #ytp. Devuelve una promesa.
function ytAPI() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res, rej) => {
    window.onYouTubeIframeAPIReady = () => {
      yt = new window.YT.Player('ytp', {
        width: '100%', height: '100%',
        playerVars: Object.assign({ autoplay: 1, playsinline: 1, rel: 0 },
          /^https?:$/.test(location.protocol) ? { origin: location.origin, widget_referrer: location.href } : {}),
        events: { onReady: () => res(yt), onStateChange: ytState, onError: ytErr },
      });
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytReady = null; rej(new Error('No se pudo cargar YouTube (¿sin conexión?).')) };
    document.head.appendChild(s);
  });
  return ytReady;
}

async function playYT(item) {
  say('Cargando YouTube…');
  try { await ytAPI() } catch (e) { say(e.message, true); return }
  if (state.cur !== item) return;
  needSeek = rnd.checked;
  if (item.type === 'yt') yt.loadVideoById(item.id);
  else { pendingList = item; yt.cuePlaylist({ listType: 'playlist', list: item.list }) }
}

function ytState(e) {
  const s = e.data;
  if (s === 0) { if (auto.checked) hooks.next() }
  else if (s === 1) {
    state.errs = 0; say('');
    try { const t = yt.getVideoData().title; if (t) { titleEl.textContent = t; if (state.cur) state.cur.title = t } } catch (x) {}
    if (needSeek) { needSeek = false; try { const d = yt.getDuration(); if (d > 30) yt.seekTo(Math.random() * d * .8, true) } catch (x) {} }
  } else if (s === 5 && pendingList) {
    const it = pendingList; pendingList = null;
    const ids = (yt.getPlaylist() || []);
    if (!ids.length) { say('La lista está vacía o es privada.', true); return }
    // Sustituye la lista por sus vídeos para que el azar sea por vídeo
    const items = ids.map(id => ({ type: 'yt', id, title: 'YouTube' }));
    state.pool = state.pool.filter(x => x !== it).concat(items);
    state.bag = state.bag.filter(x => x !== it).concat(shuffle(items.slice()));
    updCount();
    const pick = state.bag.pop();
    state.hist[state.pos] = pick; state.cur = pick; needSeek = rnd.checked;
    yt.loadVideoById(pick.id);
  }
}

function ytErr(e) {
  log('Error de YouTube ' + (e && e.data) + (e && e.data === 153 ? ' (la página debe abrirse desde una dirección https://, no como archivo)' : ''));
  // El plan B solo se prueba con vídeos sueltos; las listas pasan directamente al siguiente
  hooks.fail(state.cur, 'Este vídeo de YouTube no se puede reproducir aquí. Saltando…', undefined, !(state.cur && state.cur.type === 'yt'));
}

function stop() {
  try { yt && yt.stopVideo() } catch (e) {}
  ytBox.hidden = true;
}

export const youtubePlayer = {
  play(item) { ytBox.hidden = false; playYT(item) },
  stop,
};
