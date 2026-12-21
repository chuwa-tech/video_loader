/* Utilidades generales sin dependencias del resto del proyecto. */

// localStorage con try/catch: puede lanzar en modo privado o con file://
export function store(k, val) { try { localStorage.setItem(k, val) } catch (e) {} }
export function recall(k) { try { return localStorage.getItem(k) } catch (e) { return null } }

// Fisher-Yates in situ
export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Inserta un <script> clásico y devuelve una promesa (rechaza con Error('script'))
export function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error('script'));
    document.head.appendChild(s);
  });
}

// Traduce «Failed to fetch» a un texto útil
export function niceErr(e) {
  return e && e.message === 'Failed to fetch' ? 'bloqueado por CORS o sin conexión' : (e && e.message) || 'error';
}
