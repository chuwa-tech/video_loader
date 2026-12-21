/* Odysee (API pública de LBRY): resuelve vídeos sueltos y canales completos a elementos reproducibles. */
import { log } from './ui.js';
import { niceErr } from './util.js';

const ODY = ['https://api.na-backend.odysee.com/api/v1/proxy', 'https://api.lbry.tv/api/v1/proxy'];

// Llamada JSON-RPC. Prueba cada host con dos Content-Type (text/plain evita el preflight CORS)
// y solo reintenta ante fallos de red, no ante errores de la propia API.
async function lbry(method, params) {
  const body = JSON.stringify({ jsonrpc: '2.0', method, params });
  let lastErr;
  for (const host of ODY) {
    for (const ct of ['application/json', 'text/plain']) {
      try {
        log('→ ' + method + ' ' + host.replace('https://', '') + ' [' + ct + ']');
        const r = await fetch(host + '?m=' + method, { method: 'POST', headers: { 'Content-Type': ct }, body });
        log('  HTTP ' + r.status);
        const d = await r.json();
        if (d.error) throw new Error(d.error.message || 'error de la API');
        log('  OK');
        return d.result;
      } catch (e) {
        log('  ✗ ' + (e.name || 'Error') + ': ' + e.message);
        lastErr = e;
        // solo se reintenta con otro servidor/formato si fue un fallo de red
        if (e.message !== 'Failed to fetch' && !(e instanceof SyntaxError)) throw e;
      }
    }
  }
  throw lastErr || new Error('sin respuesta');
}

// De un «claim» de LBRY construye un elemento {type:'video'} con URL principal y alternativa (HLS)
function claimToItem(c) {
  const sd = c && c.value && c.value.source && c.value.source.sd_hash;
  if (!sd || !c.claim_id) return null;
  return {
    type: 'video',
    url: 'https://player.odycdn.com/api/v3/streams/free/' + encodeURIComponent(c.name) + '/' + c.claim_id + '/' + sd.slice(0, 6) + '.mp4',
    alts: ['https://player.odycdn.com/v6/streams/' + c.claim_id + '/' + sd + '/master.m3u8'],
    title: (c.value && c.value.title) || c.name,
  };
}

// Un vídeo suelto (lbry://…). Lanza si no se puede resolver; el llamador usa entonces el iframe de reserva.
export async function odyVideo(c) {
  const res = await lbry('resolve', { urls: [c.lbry] });
  let claim = res[c.lbry];
  if (!claim || claim.error) throw new Error((claim && claim.error && claim.error.text) || 'vídeo no encontrado');
  if (claim.reposted_claim) claim = claim.reposted_claim;
  log('  claim: ' + claim.name + ' | ' + (claim.value && claim.value.source && claim.value.source.media_type || '?') + ' | ' + claim.claim_id);
  const it = claimToItem(claim);
  if (!it) throw new Error('el vídeo no tiene fuente reproducible');
  // La URL que la propia API indica para reproducir es la más fiable
  try {
    const g = await lbry('get', { uri: 'lbry://' + claim.name + '#' + claim.claim_id, save_file: false });
    if (g && g.streaming_url) {
      log('  streaming_url: ' + g.streaming_url);
      it.alts = [it.url].concat(it.alts);
      it.url = g.streaming_url;
    }
  } catch (e) { log('  get falló: ' + niceErr(e)) }
  return it;
}

// Todos los vídeos de un canal (hasta 6 páginas de 50), ordenados por fecha
export async function odyChannel(channel) {
  const items = [];
  for (let page = 1; page <= 6; page++) {
    const res = await lbry('claim_search', {
      channel, stream_types: ['video'], has_source: true,
      page, page_size: 50, order_by: ['release_time'], no_totals: true,
    });
    const list = (res && res.items) || [];
    list.forEach(c => { const it = claimToItem(c); if (it) items.push(it) });
    if (list.length < 50) break;
  }
  return items;
}
