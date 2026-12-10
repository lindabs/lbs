// Rigenera gloss/anteprima.jpg (1200×630), l'immagine che compare quando il link viene condiviso,
// da gloss/sorgenti/anteprima.html. Serve Playwright: node gloss/sorgenti/anteprima.js
const path = require('path');
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  await p.goto('file://' + path.join(__dirname, 'anteprima.html'));
  await p.screenshot({ path: path.join(__dirname, '..', 'anteprima.jpg'), type: 'jpeg', quality: 86 });
  await b.close();
  console.log('Fatto: gloss/anteprima.jpg');
})();
