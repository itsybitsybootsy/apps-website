const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const assert = require('node:assert/strict');

// Node strips the types of the Worker module, so the real rule is tested, not a copy.
const load = () => import(pathToFileURL(path.join(__dirname, '../analytics-worker/src/conversion.ts')).href);

test('App Store outbound click is a store conversion', async () => {
  const { findConversion } = await load();
  assert.deepEqual(
    findConversion([{ k: 'nav', l: '/', t: 1 }, { k: 'outbound', l: 'apps.apple.com/de/app/skinmetrics/id1', t: 900 }]),
    { kind: 'store', t: 900 });
});

test('mailto stays its own kind; first conversion wins', async () => {
  const { findConversion } = await load();
  assert.deepEqual(findConversion([{ k: 'mailto', l: 'mailto', t: 5 }]), { kind: 'mailto', t: 5 });
  assert.equal(findConversion([
    { k: 'mailto', l: 'mailto', t: 5 }, { k: 'outbound', l: 'apps.apple.com/x', t: 9 }]).kind, 'mailto');
});

test('other outbound links and look-alike hosts are not conversions', async () => {
  const { findConversion } = await load();
  for (const l of ['github.com/x', 'apps.apple.com.evil.com/x', 'example.com/apps.apple.com', 'play.google.com/store']) {
    assert.equal(findConversion([{ k: 'outbound', l, t: 1 }]), null, l);
  }
  assert.equal(findConversion([{ k: 'nav', l: 'apps.apple.com', t: 1 }]), null);
});
