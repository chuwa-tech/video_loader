/* Cliente de la API de server.py (yt-dlp). Solo habla con el servidor: no toca reproductores ni estado.

   Endpoints:  /ping  /resolve  /stream  /download   (todos con ?key=…)  */
import { srvUrl, srvKey } from './dom.js';
import { log } from './ui.js';
import { niceErr } from './util.js';

// Dirección del servidor sin barras finales ('' si no está configurada)
export const srvBase = () => (srvUrl.value || '').trim().replace(/\/+$/, '');
const keyParam = () => encodeURIComponent(srvKey.value);

// {ok, yt_dlp, ffmpeg, hls_extension_picky} o {error}
export async function ping() {
  const r = await fetch(srvBase() + '/ping?key=' + keyParam());
  return r.json();
}

// Pregunta cómo reproducir una página. Devuelve {mode, stream, title, duration, height, vertical}.
// Lanza Error con el texto del servidor si falla.
export async function resolveVideo(page) {
  const r = await fetch(srvBase() + '/resolve?url=' + encodeURIComponent(page) + '&key=' + keyParam());
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.stream) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}

// Dirección completa del flujo para el <video> (t = segundo de inicio, solo modo ffmpeg)
export function streamUrl(d, t) {
  return srvBase() + d.stream + '&key=' + keyParam() + (t ? '&t=' + t : '');
}

export function downloadUrl(page) {
  return srvBase() + '/download?url=' + encodeURIComponent(page) + '&key=' + keyParam();
}

// Pregunta al servidor por qué falla un flujo (solo cuando el <video> da error en el plan B)
export async function diagStream(url) {
  const ctl = new AbortController();
  try {
    const r = await fetch(url, { signal: ctl.signal });
    log('  diagnóstico del flujo: HTTP ' + r.status + ' ' + (r.headers.get('content-type') || ''));
    if (r.ok) log('  el servidor SÍ entrega vídeo: el fallo suele ser un códec que el navegador no soporta (p. ej. HEVC/H.265)');
    else { const d = await r.json().catch(() => null); log('  motivo: ' + ((d && d.error) || '(sin detalle)')) }
  } catch (e) { log('  diagnóstico: ' + niceErr(e)) }
  finally { ctl.abort() }
}
