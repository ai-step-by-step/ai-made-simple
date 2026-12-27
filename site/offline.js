// What makes the site an app that can be installed: its name and pictures for each language, and the list of the files that it saves.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.dirname(fileURLToPath(import.meta.url));
const APP = 'ai-made-simple';
const NAME = 'AI Made Simple';
const PAPER = '#ffffff';
// Only for search engines and social networks, so the app does not save them.
const ONLY_ONLINE = /^(sw\.js|sitemap\.xml|assets\/(\w+\/)?share\.png)$/;

export const manifestName = 'app.webmanifest';
// The tags of the head. Each language has its own manifest, so the app opens in the language of the page that installed it.
export const appTags = (up, place) => `<link rel="manifest" href="${up}${place}${manifestName}">
<link rel="apple-touch-icon" href="${up}icons/icon-180.png">
<meta name="apple-mobile-web-app-title" content="${NAME}">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1f322c" media="(prefers-color-scheme: dark)">`;

export function manifest(lang, place, about) {
  const up = '../'.repeat(place.split('/').length - 1) || './';
  const icon = (size, purpose) => ({ src: `${up}icons/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose });
  // The same id in every language: it is one app. The address of an id always starts at the main folder of the server.
  return JSON.stringify({ id: `/${APP}/`, name: NAME, short_name: NAME, description: about, lang, start_url: './', scope: up, display: 'standalone', background_color: PAPER, theme_color: PAPER, icons: [icon(192, 'any'), icon(512, 'any'), icon(512, 'maskable')] }, null, 2);
}

const files = out => fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter(f => f.isFile() && f.name !== '.DS_Store')
  .map(f => path.relative(out, path.join(f.parentPath, f.name)).split(path.sep).join('/')).filter(f => !ONLY_ONLINE.test(f)).sort();
const mark = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
const list = out => `const APP = ${JSON.stringify(APP)};\nconst FILES = ${JSON.stringify(Object.fromEntries(files(out).map(f => [f, mark(path.join(out, f))])))};\n`;

// The last step of the build. The same files write the same sw.js, so a build without changes is not a new version.
export const writeWorker = out => fs.writeFileSync(path.join(out, 'sw.js'), list(out) + fs.readFileSync(path.join(site, 'sw.js'), 'utf8'));

// Looks at the finished site.
export function offlineProblems(out, text) {
  const problems = [];
  const worker = fs.existsSync(path.join(out, 'sw.js')) ? fs.readFileSync(path.join(out, 'sw.js'), 'utf8') : '';
  if (!worker.startsWith(list(out))) problems.push('_site/sw.js: its list is not the one of the files of the site, so the installed app would not get this version');
  for (const page of Object.keys(text)) {
    const link = text[page].match(/<link rel="manifest" href="([^"]*)">/)?.[1];
    const file = link && path.join(out, path.dirname(page), link);
    if (!file || !fs.existsSync(file)) { problems.push(`_site/${page}: needs a link to its ${manifestName}`); continue; }
    const app = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!text[page].includes(`<html lang="${app.lang}">`)) problems.push(`_site/${page}: its ${manifestName} is of another language`);
    for (const { src, sizes } of app.icons) {
      const icon = path.join(path.dirname(file), src);
      if (!fs.existsSync(icon)) { problems.push(`${path.relative(out, icon)} is missing: npm run icons --prefix source`); continue; }
      const png = fs.readFileSync(icon);
      if (`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` !== sizes) problems.push(`${path.relative(out, icon)} is not ${sizes}`);
    }
  }
  return problems;
}
