/* Selección aleatoria sin repetir hasta agotar la lista, historial y control de errores seguidos. */
import { state } from './state.js';
import { shuffle } from './util.js';
import { say } from './ui.js';
import { play } from './playback.js';

function pickNext() {
  if (!state.pool.length) return null;
  if (!state.bag.length) {
    state.bag = shuffle(state.pool.slice());
    // para no repetir el mismo vídeo dos veces seguidas al reiniciar la bolsa
    const b = state.bag;
    if (b.length > 1 && b[b.length - 1] === state.cur) { const t = b[0]; b[0] = b[b.length - 1]; b[b.length - 1] = t }
  }
  return state.bag.pop();
}

export function next() {
  const it = pickNext();
  if (!it) { say('Añade al menos una fuente válida.', true); return }
  state.hist.push(it); if (state.hist.length > 60) state.hist.shift();
  state.pos = state.hist.length - 1; play(it);
}

export function prev() {
  if (state.pos > 0) { state.pos--; play(state.hist[state.pos]) } else say('No hay vídeo anterior.');
}

// Cuenta un error y pasa al siguiente; se detiene tras demasiados errores seguidos
export function skipOnError() {
  state.errs++;
  if (state.errs >= Math.min(8, state.pool.length + 1)) { say('Demasiados errores seguidos. Revisa las fuentes.', true); return }
  next();
}
