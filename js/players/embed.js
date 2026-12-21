/* Reproductores incrustados en un <iframe>: Doodstream, Pornhub, Twitch y Odysee (de reserva).
   Un iframe no avisa del fin ni de errores, así que aquí no hay paso automático ni plan B automático
   (para estos solo sirve el botón 🛠 o el prefijo srv:). */
import { emb, idle } from '../dom.js';
import { log, say } from '../ui.js';

// URL final del iframe. Twitch exige el dominio de la página como «parent» (no vale con file://)
function embedSrc(item) {
  if (!item.twitch) return item.src;
  const host = location.hostname;
  if (!host) return null;
  const q = item.twitch + '&parent=' + encodeURIComponent(host) + '&autoplay=true';
  return item.twitch.indexOf('clip=') === 0 ? 'https://clips.twitch.tv/embed?' + q : 'https://player.twitch.tv/?' + q;
}

export const embedPlayer = {
  play(item) {
    emb.hidden = false;
    const es = embedSrc(item);
    if (es) emb.src = es;
    if (!es) {
      emb.hidden = true; idle.hidden = false;
      say('Twitch solo funciona si la página está alojada en un sitio web (no abierta como archivo).', true);
      log('Twitch necesita un dominio «parent»; esta página se abrió como archivo local.');
    } else if (item.twitch) say('Twitch incrustado: no avisa al terminar, usa «Aleatorio» para cambiar.');
    else if (item.why) say('Odysee no respondió (' + item.why + '). Si el vídeo no carga, ábrelo con el enlace de abajo.', true);
    else say('Reproductor incrustado: no avisa al terminar, usa «Aleatorio» para cambiar.');
  },
  stop() {
    emb.hidden = true;
    if (emb.getAttribute('src')) emb.removeAttribute('src');
  },
};
