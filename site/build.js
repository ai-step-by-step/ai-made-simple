// Turns the README and the lessons into web pages, with a player for each drawing.
// The text always comes from the Markdown files, so there is nothing to copy by hand.
//   npm install && npm run build   ->   ../_site/index.html
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { checkSite, checkSource, slug as headingId, stopIf } from './check.js';
import { appTags, manifest, manifestName, writeWorker } from './offline.js';
import { head, shareImage, sitemap } from './search.js';

const ORGANIZATION = 'https://github.com/ai-step-by-step';
const REPO = `${ORGANIZATION}/ai-made-simple`;

const site = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(site);
const out = path.join(root, '_site');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const slugs = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)) : [];
// Where the lessons of each language are, from the main folder. The slugs are the same in all of them.
const PLACES = { en: '', es: 'es/' };
const LESSONS = Object.fromEntries(Object.entries(PLACES).map(([lang, place]) => [lang, slugs(path.join(root, place, 'lessons'))]));
const PAGES = Object.entries(PLACES).flatMap(([lang, place]) => [`${place}index.html`, ...LESSONS[lang].map(l => `${place}lessons/${l}.html`)]);
// The words of the page that are not in the Markdown. The scripts have their own.
const WORDS = {
  en: { about: 'Complex concepts. Simple explanations.', back: 'Back', pause: 'Pause', next: 'Next', speed: 'Speed', slow: 'Slow', normal: 'Normal', keys: 'You can also use the ← and → keys.', now: 'Now', soundOff: 'Sound: off', repository: 'GitHub repository', organization: 'AI Step by Step organization' },
  es: { about: 'Conceptos complejos. Explicaciones simples.', back: 'Atrás', pause: 'Pausa', next: 'Siguiente', speed: 'Velocidad', slow: 'Lento', normal: 'Normal', keys: 'También puedes usar las teclas ← y →.', now: 'Ahora', soundOff: 'Sonido: no', repository: 'Repositorio en GitHub', organization: 'Organización AI Step by Step' },
};
const copy = (from, to) => fs.cpSync(from, path.join(out, to), { recursive: true });

// The light and dark drawings are the same except for their colors.
// Merge them into one, with a CSS variable for each pair of colors.
function mergeDrawing(name) {
  const hex = /#[0-9a-f]{3,8}\b/g;
  const light = read(root, 'assets', `${name}-light.svg`);
  const dark = read(root, 'assets', `${name}-dark.svg`).match(hex);
  const pairs = new Map();
  let i = 0;
  const svg = light.replace(hex, a => {
    const key = `${a},${dark[i++]}`;
    if (!pairs.has(key)) pairs.set(key, `--d${pairs.size}`);
    return `var(${pairs.get(key)})`;
  });
  if (i !== dark.length) throw Error(`${name}: the light and dark drawings are different`);
  const vars = [...pairs].map(([p, v]) => `${v}:light-dark(${p})`).join(';');
  return svg.replace('<svg ', `<svg style="${vars}" `);
}

const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
// The mark of GitHub, and the end of every page: where its files are, and who makes it.
const github = icon('M12 .3a12 12 0 0 0-3.8 23.38c.6.11.82-.26.82-.58v-2.04c-3.34.73-4.04-1.6-4.04-1.6-.55-1.4-1.34-1.77-1.34-1.77-1.08-.74.09-.73.09-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.8 1.3 3.49 1 .1-.78.42-1.31.76-1.61-2.66-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.8 5.62-5.48 5.92.43.37.82 1.1.82 2.22v3.29c0 .32.21.7.82.58A12 12 0 0 0 12 .3');
const footer = w => `<footer><a href="${REPO}">${github}${w.repository}</a><a href="${ORGANIZATION}">${w.organization}</a></footer>`;
const player = (name, w) => `<div class="player" id="player">
${mergeDrawing(name)}
<div class="controls" hidden>
<div class="row"><button id="back">${icon('M17 4L6 12L17 20Z')}${w.back}</button>
<button id="play">${icon('M6 4H10V20H6ZM14 4H18V20H14Z')}<span>${w.pause}</span></button>
<button id="next">${w.next}${icon('M7 4L18 12L7 20Z')}</button></div>
<span id="count"></span>
<div class="row" role="group" aria-label="${w.speed}"><button id="slow" aria-pressed="false">${w.slow}</button><button id="normal" aria-pressed="true">${w.normal}</button></div>
<p class="keys">${w.keys}</p>
<p class="sr" id="say" aria-live="polite"></p>
</div></div>`;

// One section for each heading.
const sections = html => `<section id="top">${html.replace(/<h2>(.*?)<\/h2>/g, (_, t) =>
  `</section><section id="${headingId(t)}"><h2>${t}</h2>`)}</section>`;

function write(file, { about, html, scripts = [], kind, lang = 'en' }) {
  const up = '../'.repeat(file.split('/').length - 1);
  html = html.replace(/href="([^"]+)"/g, (_, href) => {
    if (/^(\.\.\/)+issues$/.test(href)) href = `${REPO}/issues`;
    // The data folder is not part of the site: link to it on GitHub.
    if (/^(\.\.\/)+data\//.test(href)) href = `${REPO}/tree/main/data`;
    if (!/^https?:/.test(href)) href = href.replace('README.md', 'index.html').replace(/\.md\b/, '.html');
    return `href="${href}"`;
  });
  for (const [, img] of html.matchAll(/(?:\.\.\/)*assets\/((?:\w+\/)?[\w-]+\.svg)/g)) copy(path.join(root, 'assets', img), `assets/${img}`);
  fs.writeFileSync(path.join(out, file), `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8">
${head(file, about, PAGES)}
${appTags(up, PLACES[lang])}
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${up}style.css"></head><body class="${kind}">
<main>${html}</main>
${footer(WORDS[lang])}${[...scripts, 'zoom.js', 'app.js'].map(s => `\n<script src="${up}${s}"></script>`).join('')}
</body></html>
`);
}

// The first line of every page, "English | Español", as two buttons, and the rest of the page.
function takeLanguages(md) {
  const [line] = md.split('\n\n', 1);
  const buttons = marked.parseInline(line).split(' | ').map(l => l.startsWith('<a') ? l.replace('<a ', `<a lang="${/"(\.\.\/)*es\//.test(l) ? 'es' : 'en'}" `) : `<b>${l}</b>`);
  return [`<p class="langs">${buttons.join('')}</p>`, md.slice(line.length + 2)];
}

function lesson(slug, lang) {
  let md = read(root, PLACES[lang], 'lessons', `${slug}.md`);
  let languages;
  [languages, md] = takeLanguages(md);
  const scripts = ['player.js'];
  let nav = '';
  let html = marked.parse(md)
    // The first picture is the animated drawing: put the player in its place.
    .replace(/<picture>[\s\S]*?<\/picture>/, p => player(p.match(/assets\/([\w/-]+)-light\.svg/)[1], WORDS[lang]))
    .replace(/<hr>\s*<p>([\s\S]*)<\/p>\s*$/, (_, links) => { nav = `<nav>${links.replaceAll(' · ', ' ')}</nav>`; return ''; });
  html = sections(languages + html);

  // A game, if this lesson has one, goes right after the section it names.
  const dir = path.join(site, 'games', slug);
  if (fs.existsSync(dir)) {
    // {{name}} is a drawing or a piece of page: name.svg or name.html, from the folder of the game or from the shared ones.
    const file = path.join(dir, 'words.js'), texts = fs.existsSync(file) ? vm.runInNewContext(`${fs.readFileSync(file, 'utf8')};WORDS`) : {};
    if (lang !== 'en') stopIf(missingWords(slug, texts, lang));
    let game = read(dir, 'game.html').replace(/\{\{([\w-]+)\}\}/g, (_, name) => read([dir, path.dirname(dir)].flatMap(d => [path.join(d, `${name}.svg`), path.join(d, `${name}.html`)]).find(f => fs.existsSync(f)) ?? path.join(dir, `${name}.svg`)).trim());
    // [[name]] is a word or a sentence: from words.js of the game, or one of the shared ones.
    game = game.replace(/\[\[(\w+)\]\]/g, (_, name) => texts[lang]?.page[name] ?? WORDS[lang][name] ?? stopIf([`site/games/${slug}: "${name}" has no words in "${lang}"`]));
    // game.html names a section in English. In another language, it is the one in the same position.
    if (lang !== 'en') game = game.replace(/(data-after=")([\w-]+)/, (_, start, after) => start + places(md)[places(read(root, 'lessons', `${slug}.md`)).indexOf(after)]);
    const end = html.indexOf('</section>', html.indexOf(`<section id="${game.match(/data-after="([^"]+)"/)[1]}"`)) + '</section>'.length;
    html = html.slice(0, end) + game + html.slice(end);
    if (game.includes(' data-play')) { copy(path.join(site, 'games', 'play.js'), 'games/play.js'); scripts.push('games/play.js'); }
    for (const f of fs.readdirSync(dir).filter(f => !/\.(html|svg)$/.test(f))) copy(path.join(dir, f), `games/${slug}/${f}`);
    scripts.push(...fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort((a, b) => (a === 'game.js') - (b === 'game.js')).map(f => `games/${slug}/${f}`));
  }
  write(`${PLACES[lang]}lessons/${slug}.html`, { about: md.split('\n\n')[1], html: html + nav, scripts, kind: 'lesson', lang });
}

const places = md => [...md.matchAll(/^## (.+)$/gm)].map(m => headingId(m[1]));
// A translated game needs every word that the English one has.
function missingWords(slug, texts, lang) {
  if (!texts[lang]) return [`site/games/${slug}/words.js: there are no words in "${lang}" for this game`];
  const names = (o, at = '') => Object.entries(o).flatMap(([k, v]) => v && typeof v === 'object' ? names(v, `${at}${k}.`) : [at + k]);
  const has = names(texts[lang]);
  return names(texts.en).filter(n => !has.includes(n)).map(n => `site/games/${slug}/words.js: "${n}" is missing in "${lang}"`);
}

function home(lang) {
  const [languages, md] = takeLanguages(read(root, PLACES[lang], 'README.md'));
  // Each small drawing of the path also opens its lesson. The list below has the same links.
  const order = [...new Set([...md.matchAll(/\*\*\[.*?\]\(lessons\/([\w-]+)\.md\)/g)].map(m => m[1]))];
  const spots = order.map((slug, i) => {
    const r = Math.floor(i / 4), q = i % 4;
    const [x, y, w, h] = i < 12 ? [60 + (r % 2 ? 3 - q : q) * 292, 40 + r * 250, 200, 220] : [420, 730, 300, 320];
    return `<a class="spot" tabindex="-1" aria-hidden="true" href="lessons/${slug}.md" style="left:${x / 12}%;top:${y / 10.7}%;width:${w / 12}%;height:${h / 10.7}%"></a>`;
  }).join('');
  // On the home page, GitHub is also at the top, on the same line as the languages.
  const top = languages.replace('<p class="langs">', `$&<a class="github" href="${REPO}" title="${WORDS[lang].repository}">${github}GitHub</a>`);
  const html = sections(top + marked.parse(md)).replace(/<picture>(?:(?!<\/picture>)[\s\S])*path-light[\s\S]*?<\/picture>/, p => `<div class="map">${p}${spots}</div>`);
  write(`${PLACES[lang]}index.html`, { about: WORDS[lang].about, html, kind: 'home', lang });
}

stopIf(checkSource(root));
fs.rmSync(out, { recursive: true, force: true });
for (const [lang, place] of Object.entries(PLACES)) if (LESSONS[lang].length) fs.mkdirSync(path.join(out, place, 'lessons'), { recursive: true });
copy(path.join(site, 'style.css'), 'style.css');
copy(path.join(site, 'player.js'), 'player.js');
copy(path.join(site, 'zoom.js'), 'zoom.js');
copy(path.join(site, 'app.js'), 'app.js');
copy(path.join(site, 'fonts'), 'fonts');
copy(path.join(site, 'icons'), 'icons');
for (const lang in PLACES) copy(path.join(root, shareImage(lang)), shareImage(lang));
fs.writeFileSync(path.join(out, 'sitemap.xml'), sitemap(PAGES));
for (const lang in PLACES) home(lang);
for (const lang in PLACES) LESSONS[lang].forEach(slug => lesson(slug, lang));
for (const [lang, place] of Object.entries(PLACES)) fs.writeFileSync(path.join(out, place, manifestName), manifest(lang, place, WORDS[lang].about));
// After every other file, because it lists them.
writeWorker(out);
stopIf(checkSite(out));
console.log(`Built the home page and ${LESSONS.en.length} lessons in _site, in English and in Spanish. No problems found`);
