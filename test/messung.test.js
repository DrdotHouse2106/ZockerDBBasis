import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { starteTestServer } from './hilfen.js';
import { erstelleMessung, muster } from '../server/services/messung.js';

let server;
let admin;
let nina;
before(async () => {
  server = await starteTestServer();
  admin = await server.registriere('admin');
  nina = await server.registriere('nina');
});
after(async () => { await server.stoppe(); });

test('Muster: ohne Nummern, Suchbegriffe, Namen und Tokens', () => {
  assert.equal(muster('/api/artikel/123?q=zelda'), '/api/artikel/:id');
  assert.equal(muster('/api/katalog/barcode/5026555416580'), '/api/katalog/barcode/:id');
  assert.equal(muster('/api/sammlung/abc'), '/api/sammlung/:wert');
  assert.equal(muster('/api/auth/einladung/abcXYZ123'), '/api/auth/einladung/:wert');
  assert.equal(muster('/api/dateien/ab12cd34-1111-2222-3333-444455556666.webp'), '/api/dateien/:datei');
  assert.equal(muster('/assets/index-abc.js'), '/assets/*');
  assert.equal(muster('/spiel/zelda-ocarina'), '/spiel/*');
});

test('Hänger: lange Blockade steht mit Uhrzeit im Bericht', async () => {
  const messung = erstelleMessung();
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(messung.bericht().haenger, []);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1800); // hält die Ereignisschleife an
  await new Promise((r) => setTimeout(r, 50));
  const [h] = messung.bericht().haenger;
  assert.ok(h?.ms >= 1000 && !Number.isNaN(Date.parse(h.zeit)), JSON.stringify(h));
  messung.zuruecksetzen();
  assert.deepEqual(messung.bericht().haenger, []);
});

test('Ladezeiten-Bericht nur für Admins, mit Anfragen je Muster', async () => {
  await nina.api('/api/artikel');
  await nina.api('/api/artikel/999999');
  assert.equal((await nina.api('/api/admin/messung')).status, 403);
  const b = (await admin.api('/api/admin/messung')).json;
  const artikel = b.anfragen.find((a) => a.anfrage === 'GET /api/artikel');
  assert.ok(artikel?.anzahl >= 1 && artikel.mittel_ms >= 0);
  assert.ok(b.anfragen.some((a) => a.anfrage === 'GET /api/artikel/:id'));
  assert.ok(Array.isArray(b.langsam) && b.blockade_ms && b.grenze_ms === 300);
  assert.ok(!JSON.stringify(b).includes('nina'), 'keine Benutzernamen');
  assert.equal((await admin.api('/api/admin/messung/zuruecksetzen', { methode: 'POST', daten: {} })).json.ok, true);
  assert.ok(!(await admin.api('/api/admin/messung')).json.anfragen.some((a) => a.anfrage === 'GET /api/artikel'));
});
