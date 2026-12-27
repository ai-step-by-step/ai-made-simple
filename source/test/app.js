// The installed app, in one language: it saves everything, opens every page without a connection, and changes to a new version when the reader accepts.
//   node source/test/app.js        node source/test/app.js es
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { FOLDER, LANG, PLACE, LESSONS } = require('./where');

const HOME = PLACE.replace('lessons/', '');
const WORDS = {
  en: { saved: 'Saved.', fresh: 'There is a new version.', update: 'Update', later: 'Later' },
  es: { saved: 'Listo.', fresh: 'Hay una versión nueva.', update: 'Actualizar', later: 'Después' },
}[LANG];
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

(async () => {
  const { writeWorker } = await import('../../site/offline.js');
  let bad = 0, n = 0;
  const ok = (m, c) => { n++; if (!c) { bad++; console.log('FAIL', m); } };
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-made-simple-app-'));
  const copy = path.join(temporary, 'site');
  fs.cpSync(FOLDER, copy, { recursive: true });
  // The site is in a folder of its address, as on GitHub Pages. "broken" is a file that the server cannot give.
  // Without a connection it answers nothing, because the browser of the tests only stops the requests of the pages, and not the ones of the worker.
  let asked = [], broken = '', offline = false;
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, 'http://x'), name = decodeURIComponent(url.pathname).replace('/ai-made-simple/', '').replace(/(^|\/)$/, '$1index.html');
    if (offline && name === 'sw.js') return r.destroy();   // the browser looks for a new version by itself
    asked.push(name);
    if (offline) return r.destroy();
    const file = path.join(copy, name);
    if (name === broken || !fs.existsSync(file)) return r.writeHead(404).end();
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] ?? 'text/plain', 'Cache-Control': 'max-age=600' }).end(fs.readFileSync(file));
  });
  await new Promise(go => server.listen(0, '127.0.0.1', go));
  const R = `http://127.0.0.1:${server.address().port}/ai-made-simple/`;
  const profile = path.join(temporary, 'profile');
  const errors = [];

  // A normal visit saves nothing.
  const browser = await chromium.launch();
  const visit = await browser.newPage();
  await visit.goto(R + HOME);
  await visit.waitForTimeout(500);
  ok('a normal visit saves nothing', await visit.evaluate(async () => !(await navigator.serviceWorker.getRegistrations()).length && !(await caches.keys()).length));
  await browser.close();

  // Chrome with --app opens a window without its bar, as an installed app.
  const x = await chromium.launchPersistentContext(profile, { channel: 'chromium', args: [`--app=${R}${HOME}`], viewport: { width: 390, height: 844 } });
  const p = x.pages()[0] ?? await x.waitForEvent('page');
  ok('the window is the one of an installed app', await p.evaluate(() => matchMedia('(display-mode: standalone)').matches));
  const { installabilityErrors } = await (await x.newCDPSession(p)).send('Page.getInstallabilityErrors');
  ok('Chrome can install it: ' + JSON.stringify(installabilityErrors), !installabilityErrors.length);
  p.on('pageerror', e => errors.push(e.message));
  const note = p.locator('.app-note');
  const says = (text, time = 30000) => note.filter({ hasText: text }).waitFor({ timeout: time }).then(() => true, () => false);

  await p.goto(R + HOME);
  ok('says that it is saved', await says(WORDS.saved));
  const files = JSON.parse(fs.readFileSync(path.join(copy, 'sw.js'), 'utf8').match(/^const FILES = (.*);$/m)[1]);
  const count = () => p.evaluate(async () => { const s = {}; for (const k of await caches.keys()) s[k] = (await (await caches.open(k)).keys()).length; return s; });
  const marks = f => new Set(Object.values(f)).size;
  ok('has every file', (await count())['ai-made-simple/files'] === marks(files));

  ok('the bar has a color', /^rgb\(/.test(await p.evaluate(() => document.querySelector('meta[name=theme-color]')?.content)));
  // Another site at the same address. Its files must stay.
  await p.evaluate(async () => (await caches.open('ai-for-engineers/files')).put('/other', new Response('x')));

  const connection = async on => { offline = !on; await x.setOffline(!on); };
  const everyPage = async when => {
    await connection(false);
    asked = [];
    for (const f of ['', 'es/', ...LESSONS.flatMap(l => [`lessons/${l}.html`, `es/lessons/${l}.html`])]) {
      const answer = await p.goto(R + f).catch(() => null);
      ok(`${when}: ${f || 'home'} opens`, answer?.ok());
      ok(`${when}: ${f || 'home'} is complete`, await p.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); }));
        return [...document.images].every(i => i.naturalWidth) && document.fonts.check('20px Chewy') && getComputedStyle(document.body).fontFamily.includes('Patrick') && !!document.querySelector('.enlarge');
      }));
    }
    ok(`${when}: asks the server for nothing`, !asked.length);
    await connection(true);
  };
  await everyPage('without a connection');
  await connection(false);
  await p.goto(R + 'lessons/not-a-lesson.html').catch(() => {});
  ok('a page that does not exist opens the first one', p.url() === R);
  await connection(true);

  // A new version: one lesson changes, one file is new, and one goes away.
  const lesson = `${PLACE}${LESSONS[0]}.html`, old = Object.keys(files).find(f => f.endsWith('LICENSE.txt'));
  const change = words => fs.writeFileSync(path.join(copy, lesson), fs.readFileSync(path.join(copy, lesson), 'utf8').replace(/<h1>.*?<\/h1>/s, `<h1>${words}</h1>`));
  await p.goto(R + lesson);
  change('Version two');
  fs.writeFileSync(path.join(copy, 'new.txt'), 'new');
  fs.rmSync(path.join(copy, old));
  writeWorker(copy);
  asked = [];
  // First, the server does not give one of the files: the reader stays in the old version, and nothing breaks.
  broken = 'new.txt';
  await p.reload();
  await p.waitForTimeout(1500);
  ok('half a version is never shown', !(await p.textContent('h1')).includes('two') && !(await note.textContent()));
  broken = '';
  await p.reload();
  ok('says that there is a new version', await says(WORDS.fresh));
  ok('downloads only what changed', [...new Set(asked)].sort().join() === [lesson, 'new.txt', 'sw.js'].sort().join());
  ok('the page does not change alone', !(await p.textContent('h1')).includes('two'));
  if (process.env.PICTURE) await p.screenshot({ path: process.env.PICTURE });
  ok('the message fits in a phone', await p.evaluate(() => { const b = document.querySelector('.app-note').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; }));
  await note.getByRole('button', { name: WORDS.later }).click();
  await p.goto(R + HOME);
  await p.waitForTimeout(600);
  ok('"Later" is respected on the next page', !(await note.textContent()));
  await p.goto(R + lesson);
  await p.evaluate(() => sessionStorage.clear());
  await p.reload();
  ok('asks again in another visit', await says(WORDS.fresh));
  await Promise.all([p.waitForEvent('load'), note.getByRole('button', { name: WORDS.update }).click()]);
  ok('the button opens the new version', (await p.textContent('h1')).includes('two'));
  await p.waitForTimeout(500);
  const now = JSON.parse(fs.readFileSync(path.join(copy, 'sw.js'), 'utf8').match(/^const FILES = (.*);$/m)[1]), stores = await count();
  ok('what is not used any more is deleted', stores['ai-made-simple/files'] === marks(now));
  ok('the files of another site stay', stores['ai-for-engineers/files'] === 1);
  await everyPage('the new version, without a connection');

  // The app stays open, and another version comes.
  await p.goto(R + lesson);
  change('Version three');
  writeWorker(copy);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok('looks for a new version when the reader comes back', await says(WORDS.fresh));
  // Without pressing the button: closing the app and opening it again is enough.
  await x.close();
  const y = await chromium.launchPersistentContext(profile, { channel: 'chromium', args: [`--app=${R}${lesson}`] });
  const q = y.pages()[0] ?? await y.waitForEvent('page');
  await q.waitForTimeout(1500);
  await q.goto(R + lesson);
  ok('closing the app also changes the version', (await q.textContent('h1')).includes('three'));
  // If the device deletes the saved files, they come back.
  await q.evaluate(() => caches.delete('ai-made-simple/files'));
  await q.reload();
  let back = 0;
  for (let i = 0; i < 60 && back !== marks(now); i++) {
    await q.waitForTimeout(250);
    back = await q.evaluate(async () => (await (await caches.open('ai-made-simple/files')).keys()).length);
  }
  ok(`saved files that were deleted come back: ${back} of ${marks(now)}`, back === marks(now));
  await y.close();
  server.close();
  ok('no errors in the pages: ' + errors.join(), !errors.length);
  fs.rmSync(temporary, { recursive: true, force: true });
  console.log(`${LANG}: ${n - bad} of ${n}`);
  process.exitCode = bad ? 1 : 0;
})();
