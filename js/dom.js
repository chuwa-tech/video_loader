/* Referencias a los elementos de index.html. Se resuelven una sola vez al cargar el módulo
   (los módulos se ejecutan con el DOM ya analizado). */
export const $ = s => document.querySelector(s);

// Escenario y reproductores
export const stage = $('#stage');
export const v = $('#v');          // <video>: enlaces directos, HLS y plan B
export const ytBox = $('#yt');     // contenedor de YouTube
export const dmBox = $('#dm');     // contenedor de Dailymotion
export const emb = $('#emb');      // <iframe> de reproductores incrustados
export const idle = $('#idle');    // pantalla inicial

// Texto y estado
export const titleEl = $('#title');
export const statusEl = $('#status');
export const countEl = $('#count');
export const openLnk = $('#openLnk');
export const logEl = $('#log');
export const logBox = $('#logBox');

// Controles
export const txt = $('#sources');
export const srcBox = $('#srcBox');
export const auto = $('#auto');
export const rnd = $('#rnd');
export const viaSrv = $('#viaSrv');
export const fmtSel = $('#fmt');

// Ajustes del servidor y de Dailymotion
export const dlBox = $('#dlBox');
export const srvUrl = $('#srvUrl');
export const srvKey = $('#srvKey');
export const dmPidEl = $('#dmPid');
