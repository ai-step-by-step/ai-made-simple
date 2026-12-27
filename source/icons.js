// Makes the pictures of the installed app: site/icons/. It is the robot of the cover.
//   npm run icons --prefix source        it uses the browser of the tests
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const d = require('./drawings/crayon');
const { pal } = require('./drawings/scene');
const { ROOT } = require('./files');

const FOLDER = path.join(ROOT, 'site', 'icons');
// Android can cut the picture in a circle, so the robot stays inside the middle.
function draw(size) {
  d.setSeed(232);
  const robot = d.robotG({}).replace(/ class="[^"]*"/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><rect width="512" height="512" fill="${pal.light.sun ?? '#fff3c4'}"/><g id="robot">${robot}</g></svg>`.replace(/var\(--(\w+)\)/g, (_, k) => pal.light[k]);
}

(async () => {
  fs.mkdirSync(FOLDER, { recursive: true });
  const browser = await chromium.launch();
  for (const size of [180, 192, 512]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${draw(size)}`);
    // Put the drawing in the middle, at 62 % of the picture.
    await page.evaluate(() => {
      const robot = document.getElementById('robot'), b = robot.getBBox(), k = 318 / Math.max(b.width, b.height);
      robot.setAttribute('transform', `translate(${256 - (b.x + b.width / 2) * k} ${256 - (b.y + b.height / 2) * k}) scale(${k})`);
    });
    await page.screenshot({ path: path.join(FOLDER, `icon-${size}.png`) });
    await page.close();
    console.log(`wrote site/icons/icon-${size}.png`);
  }
  await browser.close();
})();
