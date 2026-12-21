/* Interpretación de las fuentes (una por línea) y construcción de la lista de reproducción.

   classify(línea) -> elemento | null. Tipos que puede devolver:
     video   {url, title, alts?}              <video> (+ hls.js si es .m3u8)
     yt      {id, title, vertical?}           YouTube
     ytlist  {list, title}                    lista de YouTube (se expande al reproducirla)
     dm      {id, page, title}                Dailymotion
     embed   {src | twitch, page, title}      iframe incrustado
     srv     {page, title}                    plan B: siempre a través del servidor yt-dlp
   y tipos intermedios que build() resuelve y nunca llegan a la lista: list, odychannel, odyvideo. */
import { txt } from './dom.js';
import { state } from './state.js';
import { say, updCount } from './ui.js';
import { niceErr } from './util.js';
import { odyVideo, odyChannel } from './odysee.js';

export function classify(line) {
  if (/^srv:/i.test(line)) {
    const p = line.slice(4).trim();
    try { const x = new URL(p); if (/^https?:$/.test(x.protocol)) return { type: 'srv', page: p, title: x.hostname } } catch (e) {}
    return null;
  }
  let u; try { u = new URL(line) } catch (e) { return null }
  if (!/^https?:$/.test(u.protocol)) return null;
  const h = u.hostname.replace(/^(www|m|music)\./, '');
  if (h === 'youtube.com' || h === 'youtu.be') {
    const list = u.searchParams.get('list');
    if (list) return { type: 'ytlist', list, title: 'Lista de YouTube' };
    let id = u.searchParams.get('v'), isShort = false;
    if (!id) { const m = u.pathname.match(/^\/(shorts|embed|live)\/([\w-]{11})/); if (m) { id = m[2]; isShort = m[1] === 'shorts' } }
    if (!id && h === 'youtu.be') id = u.pathname.slice(1, 12);
    return id ? { type: 'yt', id, title: isShort ? 'YouTube Short' : 'YouTube', vertical: isShort } : null;
  }
  if (h === 'dailymotion.com' || h === 'dai.ly' || h === 'geo.dailymotion.com' || h === 'cdndirector.dailymotion.com') {
    let id = null;
    if (h === 'dai.ly') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'cdndirector.dailymotion.com') {
      // Enlace directo firmado (caduca): se extrae el ID y se usa el reproductor de Dailymotion
      const m = u.pathname.match(/\/video\/([a-z0-9]+)\.[a-z0-9]+$/i); if (m) id = m[1];
    } else {
      id = u.searchParams.get('video');
      if (!id) { const m = u.pathname.match(/^\/(?:embed\/)?video\/([a-z0-9]+)/i); if (m) id = m[1] }
    }
    return id && /^[a-z0-9]+$/i.test(id) ? { type: 'dm', id, page: 'https://www.dailymotion.com/video/' + id, title: 'Dailymotion ' + id } : null;
  }
  if (/^(dood\w*|d0o0d|d000d|ds2play|doods)\./.test(h)) {
    const m = u.pathname.match(/^\/[de]\/([\w-]+)/);
    return m ? { type: 'embed', src: u.origin + '/e/' + m[1], page: line, title: 'Doodstream ' + m[1] } : null;
  }
  if (/(^|\.)pornhub\.[a-z]+$/.test(h)) {
    const k = u.searchParams.get('viewkey');
    return k && /^\w+$/.test(k) ? { type: 'embed', src: 'https://www.pornhub.com/embed/' + k, page: line, title: 'Vídeo ' + k } : null;
  }
  if (h === 'rumble.com') {
    // El ID de la página no es el del reproductor incrustado: solo yt-dlp sabe pasar de uno a otro
    return /^\/(v[\w]+-.*\.html|embed\/v[\w]+)/.test(u.pathname) ? { type: 'srv', page: line, title: 'Rumble' } : null;
  }
  if (h === 'twitch.tv' || h === 'clips.twitch.tv') {
    const p = u.pathname.split('/').filter(Boolean);
    const mk = (q, t) => ({ type: 'embed', twitch: q, page: line, title: t });
    if (h === 'clips.twitch.tv' && p[0]) return mk('clip=' + p[0], 'Clip de Twitch');
    if (p[0] === 'videos' && p[1]) return mk('video=v' + p[1].replace(/^v/, ''), 'Vídeo de Twitch');
    if (p[1] === 'clip' && p[2]) return mk('clip=' + p[2], 'Clip de Twitch');
    if (p[0] && !['directory', 'downloads', 'settings', 'videos'].includes(p[0])) return mk('channel=' + p[0], 'Twitch · ' + p[0]);
    return null;
  }
  if (h === 'odysee.com' || h === 'lbry.tv') {
    const p = u.pathname.replace(/^\/\$\/(embed|download)\//, '/').split('/').filter(Boolean)
      .map(x => { try { return decodeURIComponent(x) } catch (e) { return x } });
    const L = s => s.replace(':', '#');
    if (p.length === 1 && p[0][0] === '@') return { type: 'odychannel', channel: L(p[0]), title: p[0] };
    if (p.length === 2 && p[0][0] === '@') return {
      type: 'odyvideo', lbry: 'lbry://' + L(p[0]) + '/' + L(p[1]),
      embed: 'https://odysee.com/$/embed/' + p[0] + '/' + p[1], title: p[1].replace(/:\w*$/, '').replace(/-/g, ' '),
    };
    if (p.length === 1 && p[0][0] !== '$') return {
      type: 'odyvideo', lbry: 'lbry://' + L(p[0]),
      embed: 'https://odysee.com/$/embed/' + p[0], title: p[0].replace(/:\w*$/, '').replace(/-/g, ' '),
    };
    return null;
  }
  if (/\.(txt|json|m3u)$/i.test(u.pathname)) return { type: 'list', url: line };
  let name = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
  try { name = decodeURIComponent(name) } catch (e) {}
  // Una página web (.html, .php…) no es un archivo de vídeo: solo el servidor puede sacarle el vídeo
  if (/\.(html?|php\d?|aspx?)$/i.test(u.pathname)) return { type: 'srv', page: line, title: name };
  return { type: 'video', url: line, title: name };
}

// Descarga una lista remota (el servidor debe permitir CORS). .json: array de strings u objetos con url/src.
async function fetchList(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const t = await r.text();
  if (/\.json$/i.test(new URL(url).pathname)) {
    const d = JSON.parse(t);
    const arr = Array.isArray(d) ? d : (d.videos || d.items || []);
    return arr.map(x => typeof x === 'string' ? x : (x && (x.url || x.src))).filter(Boolean);
  }
  return t.split(/\r?\n/);
}

// Lee el cuadro de fuentes y rellena state.pool (más los archivos locales)
export async function build() {
  const out = [], fails = [], seen = new Set();
  async function add(line, depth) {
    line = (line || '').trim();
    if (!line || line[0] === '#') return;
    const c = classify(line);
    if (!c) { fails.push(line); return }
    if (c.type === 'list') {
      if (depth > 0) { fails.push(line); return }
      try { for (const l of await fetchList(c.url)) await add(l, depth + 1) }
      catch (e) { fails.push(line + ' (' + (e.message === 'Failed to fetch' ? 'bloqueado por CORS o sin conexión' : e.message) + ')') }
      return;
    }
    if (c.type === 'odychannel') {
      try {
        const items = await odyChannel(c.channel);
        if (!items.length) fails.push(line + ' (sin vídeos)');
        items.forEach(it => { if (!seen.has(it.url)) { seen.add(it.url); out.push(it) } });
      } catch (e) { fails.push(line + ' (' + niceErr(e) + ')') }
      return;
    }
    if (c.type === 'odyvideo') {
      let it = null, why = 'no se pudo resolver el vídeo';
      try { it = await odyVideo(c) } catch (e) { why = niceErr(e) }
      // Si la API no responde, se usa el reproductor incrustado de Odysee
      const k = it ? it.url : c.embed;
      if (!seen.has(k)) { seen.add(k); out.push(it || { type: 'embed', src: c.embed, page: c.embed.replace('/$/embed/', '/'), title: c.title, why }) }
      return;
    }
    // Clave de deduplicación: si añades un tipo nuevo, incluye aquí su campo identificador
    const key = c.type + '|' + (c.url || c.id || c.list || c.src || c.twitch || c.page);
    if (seen.has(key)) return;
    seen.add(key); out.push(c);
  }
  say('Cargando fuentes…');
  for (const l of txt.value.split(/\r?\n/)) await add(l, 0);
  state.pool = out.concat(state.locals); state.bag = []; updCount();
  if (fails.length) say('No se pudieron leer ' + fails.length + ': ' + fails[0].slice(0, 80) + (fails.length > 1 ? '…' : ''), true); else say('');
}
