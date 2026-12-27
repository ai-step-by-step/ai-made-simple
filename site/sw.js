// Keeps the whole site on the device, so the installed app also works without a connection.
// The build writes two lines above this one: APP, the name of the app, and FILES, every file of this version with a mark of its content.
// A new version is a different FILES, so the browser notices it. It downloads only the files whose mark is new, and waits:
// the version that the reader has open does not change until they accept, or until they close the app.
const ROOT = self.registration.scope;
// Other sites can share this address, so the name of the store has the name of the app.
const STORE = `${APP}/files`;
const key = mark => `${ROOT}_saved/${mark}`;

async function save(store, mark, name) {
  // The mark in the address skips the old copies that the browser and the web server keep for some minutes.
  const answer = await fetch(`${ROOT}${encodeURI(name)}?saved=${mark}`, { cache: 'no-store' });
  if (!answer.ok) throw Error(`${name}: ${answer.status}`);
  const body = await answer.arrayBuffer();
  const found = [...new Uint8Array(await crypto.subtle.digest('SHA-256', body))].map(b => b.toString(16).padStart(2, '0')).join('');
  // A file of another version, for example while the new one is being published. The browser tries again later.
  if (!found.startsWith(mark)) throw Error(`${name} is from another version`);
  await store.put(key(mark), new Response(body, { headers: { 'Content-Type': answer.headers.get('Content-Type') ?? 'application/octet-stream' } }));
}

// Downloads what is not saved yet. If it stops in the middle, the next time it continues from there.
async function fill() {
  const store = await caches.open(STORE);
  const have = new Set((await store.keys()).map(r => r.url));
  const missing = [...new Map(Object.entries(FILES).map(([name, mark]) => [mark, name]))].filter(([mark]) => !have.has(key(mark)));
  const work = async () => { while (missing.length) await save(store, ...missing.pop()); };
  await Promise.all(Array.from({ length: 6 }, work));
}

async function clean() {
  const store = await caches.open(STORE), used = new Set(Object.values(FILES).map(key));
  await Promise.all((await store.keys()).filter(r => !used.has(r.url)).map(r => store.delete(r)));
}

const saved = async name => (await caches.open(STORE)).match(key(FILES[name]));

async function answer(request, name) {
  const copy = FILES[name] && await saved(name);
  if (copy) return copy;
  try { return await fetch(request); } catch (e) {
    // Without a connection, a page that is not in this version opens the first one.
    if (request.mode === 'navigate' && await saved('index.html')) return Response.redirect(ROOT);
    throw e;
  }
}

self.addEventListener('install', e => e.waitUntil(fill()));
self.addEventListener('activate', e => e.waitUntil(clean().then(() => self.clients.claim())));
self.addEventListener('message', e => {
  if (e.data === 'use') self.skipWaiting();
  // The browser can delete saved files when the device is full. This brings them back.
  if (e.data === 'fill') e.waitUntil(fill().catch(() => {}));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), here = url.origin + url.pathname;
  if (e.request.method !== 'GET' || !here.startsWith(ROOT)) return;
  let name = decodeURIComponent(here.slice(ROOT.length));
  // A folder without its last slash: the links of its page need it.
  if (FILES[`${name}/index.html`]) return e.respondWith(Response.redirect(`${here}/${url.search}`));
  if (!name || name.endsWith('/')) name += 'index.html';
  if (FILES[name] || e.request.mode === 'navigate') e.respondWith(answer(e.request, name));
});
