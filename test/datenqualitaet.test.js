import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { starteTestServer } from './hilfen.js';

let server;
let admin;
let nina;
before(async () => {
  server = await starteTestServer();
  admin = await server.registriere('admin');
  nina = await server.registriere('nina');
});
after(async () => { await server.stoppe(); });

test('Datenqualität: Bericht nur für Admins, findet Plattform und Fassung im Titel, ohne Personenbezug', async () => {
  for (const titel of ['FIFA 12 PS3', 'Tetris (Platinum)', 'Wii Sports']) {
    assert.equal((await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'spiel', titel } })).status, 201);
  }
  assert.equal((await nina.api('/api/admin/datenqualitaet')).status, 403);
  const r = await admin.api('/api/admin/datenqualitaet');
  assert.equal(r.status, 200);
  const titel = (id) => r.json.pruefungen.find((p) => p.id === id).beispiele.map((b) => b.titel);
  assert.deepEqual(titel('plattform_im_titel'), ['FIFA 12 PS3']);
  assert.deepEqual(titel('fassung_im_titel'), ['Tetris (Platinum)']);
  assert.equal(r.json.pruefungen.find((p) => p.id === 'ohne_katalog').anzahl, 3);
  assert.ok(r.json.pruefungen.every((p) => typeof p.titel === 'string'));
  assert.doesNotMatch(JSON.stringify(r.json), /nina/);
});

test('Datenqualität: Region fehlt oder steht im Titel', async () => {
  await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'spiel', titel: 'Metroid Prime US Version', region: 'pal_de' } });
  const r = await admin.api('/api/admin/datenqualitaet');
  const p = (id) => r.json.pruefungen.find((x) => x.id === id);
  assert.ok(p('ohne_region').anzahl >= 3);
  assert.deepEqual(p('region_im_titel').beispiele.map((b) => [b.titel, b.region]), [['Metroid Prime US Version', 'PAL-DE']]);
  assert.equal(p('region_passt_nicht').anzahl, 0);
});

test('Das Beispiel aus der Tour nimmt seinen eigenen Katalogeintrag mit, andere eigene Einträge bleiben', async () => {
  const a = (await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'spiel', titel: 'Super Mario World (Beispiel)' } })).json;
  assert.ok(a.katalog_id);
  assert.equal((await nina.api(`/api/katalog/${a.katalog_id}`)).status, 200);
  assert.equal((await nina.api(`/api/artikel/${a.id}`, { methode: 'DELETE' })).status, 204);
  assert.equal((await nina.api(`/api/katalog/${a.katalog_id}`)).status, 404);
});

test('Bewusst angelegte eigene Katalogeinträge bleiben nach dem Löschen des Exemplars', async () => {
  const a = (await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'spiel', titel: 'Eigenes Spiel ohne Katalog' } })).json;
  assert.equal((await nina.api(`/api/artikel/${a.id}`, { methode: 'DELETE' })).status, 204);
  assert.equal((await nina.api(`/api/katalog/${a.katalog_id}`)).status, 200);
});

test('Datenqualität: Konsolen, Zubehör, Merch, Fotos und Plattformen', async () => {
  const { db } = server;
  const konsole = (await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'konsole', titel: 'Selbstbau-Konsole' } })).json;
  const merch = (await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'merch', titel: 'Tasse' } })).json;
  db.prepare("UPDATE artikel SET region = 'pal_de' WHERE id = ?").run(merch.id);
  db.prepare("UPDATE artikel SET region = 'pal_fr' WHERE id = ?").run(konsole.id);
  db.prepare(`INSERT INTO medien (katalog_id, benutzer_id, art, sichtbarkeit, datei, mime, groesse, region, artikel_id)
    VALUES (?, ?, 'foto_geraet', 'privat', 'k.jpg', 'image/jpeg', 1, 'pal_de', ?)`).run(konsole.katalog_id, konsole.benutzer_id ?? db.prepare('SELECT benutzer_id FROM artikel WHERE id = ?').pluck().get(konsole.id), konsole.id);
  db.prepare("INSERT INTO plattformen (name, kurz, typ) VALUES ('Radofin 3011 (Jeux Vidéo)', 'Radofin 3011 (Jeux V', 'konsole')").run();
  const r = (await admin.api('/api/admin/datenqualitaet')).json;
  const p = (id) => r.pruefungen.find((x) => x.id === id);
  assert.deepEqual(p('sonstige_ohne_katalog').beispiele.map((b) => [b.titel, b.typ]).sort(), [['Selbstbau-Konsole', 'konsole'], ['Tasse', 'merch']]);
  assert.deepEqual(p('hardware_ohne_plattform').beispiele.map((b) => b.titel), ['Selbstbau-Konsole']);
  assert.equal(p('hardware_ohne_region').anzahl, 0);
  assert.deepEqual(p('merch_mit_region').beispiele.map((b) => b.titel), ['Tasse']);
  assert.deepEqual(p('foto_region_passt_nicht').beispiele.map((b) => [b.titel, b.region, b.foto_region]), [['Selbstbau-Konsole', 'PAL-FR', 'PAL-DE']]);
  assert.deepEqual(p('plattform_ohne_konsole').beispiele.map((b) => b.titel), ['Radofin 3011 (Jeux Vidéo)'], 'feste Plattformen zählen nicht');
  assert.deepEqual(p('kurzname_abgeschnitten').beispiele.map((b) => b.kurz), ['Radofin 3011 (Jeux V']);
  assert.equal(r.sonstige_gesamt.konsole, 1);
  assert.doesNotMatch(JSON.stringify(r), /nina/);
});

test('Datenqualität: freigegebene eigene Katalogeinträge (Figuren, seltene Geräte) zählen als offiziell', async () => {
  const a = (await nina.api('/api/artikel', { methode: 'POST', daten: { typ: 'konsole', titel: 'Freigegebenes Gerät' } })).json;
  const titel = async () => (await admin.api('/api/admin/datenqualitaet')).json.pruefungen.find((x) => x.id === 'sonstige_ohne_katalog').beispiele.map((b) => b.titel);
  assert.ok((await titel()).includes('Freigegebenes Gerät'));
  server.db.prepare("UPDATE katalog SET status = 'freigegeben' WHERE id = ?").run(a.katalog_id);
  assert.ok(!(await titel()).includes('Freigegebenes Gerät'));
});
