// Merch, das am Katalogeintrag eines Spiels angelegt wird (z. B. Soundtrack über die Spieleseite): eigener Eintrag, Spiel als „gehört zu“.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { starteTestServer } from './hilfen.js';

const server = await starteTestServer();
after(() => server.stoppe());

test('Merch am Katalogeintrag eines Spiels: Spiel wird „gehört zu“, Fotos landen nicht beim Spiel', async () => {
  const admin = await server.registriere('admin');
  const spiel = (await admin.api('/api/katalog', { methode: 'POST', daten: { typ: 'spiel', titel: 'Soundtrack-Spiel', plattformen: ['Xbox One'], veroeffentlichen: true } })).json;
  const r = await admin.api('/api/artikel', { methode: 'POST', daten: { typ: 'merch', titel: 'Soundtrack (Steelbook)', katalog_id: spiel.id } });
  assert.equal(r.status, 201, r.text);
  assert.notEqual(r.json.katalog_id, spiel.id);
  assert.equal(r.json.spiel_katalog_id, spiel.id);
  // Spiele bleiben am Spiel
  const s = (await admin.api('/api/artikel', { methode: 'POST', daten: { typ: 'spiel', titel: 'Soundtrack-Spiel', katalog_id: spiel.id } })).json;
  assert.equal(s.katalog_id, spiel.id);
});

test('Merch hat keine Region – auch wenn das Formular die Voreinstellung mitschickt', async () => {
  const anna = await server.registriere('anna');
  const m = (await anna.api('/api/artikel', { methode: 'POST', daten: { typ: 'merch', titel: 'Soundtrack', region: 'pal_de' } })).json;
  assert.equal(m.region, null);
  const g = (await anna.api(`/api/artikel/${m.id}`, { methode: 'PUT', daten: { ...m, region: 'pal_de' } })).json;
  assert.equal(g.region, null);
  const s = (await anna.api('/api/artikel', { methode: 'POST', daten: { typ: 'spiel', titel: 'Spiel', region: 'pal_de' } })).json;
  assert.equal(s.region, 'pal_de', 'Spiele behalten die Region');
});
