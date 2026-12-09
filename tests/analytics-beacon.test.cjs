const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const BEACON = /<script[^>]*\ssrc="\/?assets\/js\/analytics\.js(\?[^"]*)?"/;

// Pages that must report. 404 needs main.missing, otherwise the beacon cannot set the 404 flag.
const WITH_BEACON = [
  'index.html', 'en/index.html', 'legal/datenschutz.html', 'legal/privacy-en.html',
  '404.html', 'legal/support.html',
];
for (const page of WITH_BEACON) assert(BEACON.test(read(page)), `${page} must load analytics.js`);
assert(/<main[^>]*class="[^"]*\bmissing\b/.test(read('404.html')), '404.html needs main.missing for the 404 flag');
assert(/document\.querySelector\('main\.missing'\)/.test(read('assets/js/analytics.js')));
