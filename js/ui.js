/* Funciones de interfaz compartidas: registro, mensajes de estado, contador y formato del escenario. */
import { logEl, statusEl, countEl, stage, fmtSel } from './dom.js';
import { state } from './state.js';

// Añade una línea con hora al panel «Registro»
export function log(m) {
  if (logEl) {
    logEl.value += new Date().toLocaleTimeString() + ' ' + m + '\n';
    logEl.scrollTop = logEl.scrollHeight;
  }
}

// Mensaje bajo el reproductor; err=true lo pone en rojo
export function say(t, err) {
  statusEl.textContent = t || '';
  statusEl.className = err ? 'err' : '';
}

export function updCount() {
  countEl.textContent = state.pool.length ? '· ' + state.pool.length + ' elementos' : '';
}

// Formato vertical (reels): activo si el selector es «v», o «auto» y el vídeo es vertical
export function layout(vert) {
  stage.classList.toggle('vert', fmtSel.value === 'v' || (fmtSel.value === 'auto' && !!vert));
}

// Vuelca los errores globales de la página al registro
export function initErrorLogging() {
  window.addEventListener('error', e => log('Error de página: ' + e.message));
  window.addEventListener('unhandledrejection', e => log('Promesa rechazada: ' + (e.reason && e.reason.message || e.reason)));
}
