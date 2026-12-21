/* Punto de entrada: conecta los módulos, registra los eventos de la interfaz y restaura los ajustes guardados. */
import { $, txt, srcBox, auto, rnd, viaSrv, fmtSel, dlBox, srvUrl, srvKey, dmPidEl, statusEl } from './dom.js';
import { state } from './state.js';
import { hooks } from './hooks.js';
import { store, recall, niceErr } from './util.js';
import { log, say, layout, initErrorLogging } from './ui.js';
import { build } from './sources.js';
import { next, prev, skipOnError } from './navigation.js';
import { initNative } from './players/native.js';
import { srvBase, ping, downloadUrl } from './server-api.js';
import { pageOf, playViaServer, fail } from './fallback.js';

// Se rompen las dependencias circulares con los «hooks»
hooks.next = next; hooks.skip = skipOnError; hooks.fail = fail;
initErrorLogging();
initNative();

async function start() {
  store('va_sources', txt.value);
  state.errs = 0;
  await build();
  if (state.pool.length) { srcBox.open = false; next() }
  else if (!statusEl.textContent) say('No hay fuentes válidas.', true);
}
const nextOrStart = () => { state.errs = 0; state.pool.length ? next() : start() };

$('#startBtn').addEventListener('click', start);
$('#loadBtn').addEventListener('click', start);
$('#nextBtn').addEventListener('click', nextOrStart);
$('#prevBtn').addEventListener('click', prev);
$('#files').addEventListener('change', e => {
  const fs = [...e.target.files]; if (!fs.length) return;
  state.locals = state.locals.concat(fs.map(f => ({ type: 'video', url: URL.createObjectURL(f), title: f.name })));
  e.target.value = ''; start();
});
auto.addEventListener('change', () => store('va_auto', auto.checked ? '1' : '0'));
rnd.addEventListener('change', () => store('va_rnd', rnd.checked ? '1' : '0'));
fmtSel.addEventListener('change', () => { store('va_fmt', fmtSel.value); layout(state.cur && state.cur.vertical) });
dmPidEl.addEventListener('change', () => store('va_dmpid', dmPidEl.value.trim()));
document.addEventListener('keydown', e => {
  if (/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') nextOrStart();
  else if (e.key === 'ArrowLeft') prev();
});

/* ---------- Servidor yt-dlp (plan B y descargas) ---------- */
$('#srvSave').addEventListener('click', () => {
  store('va_srv', srvUrl.value.trim()); store('va_srvkey', srvKey.value);
  say('Ajustes del servidor guardados.');
});
$('#srvTest').addEventListener('click', async () => {
  const base = srvBase();
  if (!base) { say('Escribe primero la dirección del servidor.', true); return }
  try {
    log('Probando servidor ' + base);
    const d = await ping();
    if (d.ok) say('Servidor conectado ✓ (yt-dlp ' + d.yt_dlp + (d.ffmpeg ? ', ffmpeg ✓' : ', SIN ffmpeg: no funcionarán HLS ni vídeo+audio separados') + ')');
    else say('El servidor responde, pero la clave es incorrecta.', true);
  } catch (e) {
    log('Servidor: ' + niceErr(e));
    say('No se pudo conectar. Revisa la dirección y que ambos usen https (o ambos http).', true);
  }
});
$('#srvPlayBtn').addEventListener('click', () => {
  const cur = state.cur;
  if (!cur) { say('Primero reproduce un vídeo.', true); return }
  const page = pageOf(cur);
  if (!/^https?:/i.test(page)) { say('Este vídeo no tiene un enlace web que enviar al servidor.', true); return }
  playViaServer(cur, page, true);
});
viaSrv.addEventListener('change', () => store('va_viasrv', viaSrv.checked ? '1' : '0'));
$('#dlBtn').addEventListener('click', () => {
  const cur = state.cur;
  if (!cur) { say('Primero reproduce un vídeo.', true); return }
  if (!srvBase()) { dlBox.open = true; say('Configura primero la dirección de tu servidor.', true); return }
  const page = pageOf(cur);
  if (!page) { say('No tengo el enlace original de este vídeo.', true); return }
  if (/^blob:/.test(page)) { say('Es un archivo de tu móvil: ya lo tienes guardado.'); return }
  log('Descarga solicitada: ' + page);
  const a = document.createElement('a'); a.href = downloadUrl(page); a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  say('Descarga solicitada: el servidor tarda un poco en prepararla.');
});

/* ---------- Ajustes guardados ---------- */
if (recall('va_dmpid')) dmPidEl.value = recall('va_dmpid');
if (recall('va_srv')) srvUrl.value = recall('va_srv');
if (recall('va_srvkey')) srvKey.value = recall('va_srvkey');
const saved = recall('va_sources');
if (saved) { txt.value = saved; $('#idleHint').textContent = 'Fuentes guardadas cargadas' }
if (recall('va_auto') === '0') auto.checked = false;
if (recall('va_viasrv') === '0') viaSrv.checked = false;
if (recall('va_rnd') === '1') rnd.checked = true;
{ const f = recall('va_fmt'); if (f === 'auto' || f === 'h' || f === 'v') fmtSel.value = f }
