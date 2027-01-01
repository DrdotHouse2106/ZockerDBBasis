// Katalogeintrag am Exemplar wählen, Filter „ohne Katalogeintrag“, Barcode-Zuordnung und frühere Titel (weitere_titel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starteTestServer } from './hilfen.js';

const post = (c, pfad, daten) => c.api(pfad, { methode: 'POST', daten });
const put = (c, pfad, daten) => c.api(pfad, { methode: 'PUT', daten });

test('Filter „Ohne Katalogeintrag“: ohne katalog_id oder nur mit eigenem privatem Eintrag', async () => {
  const server = await starteTestServer();
  try {
    const { db, kontext } = server;
    const chef = await server.registriere('chef');
    const anna = await server.registriere('anna');
    const offiziell = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Super Metroid', plattformen: ['Super Nintendo'], veroeffentlichen: true })).json;
    const mitKatalog = (await post(anna, '/api/artikel', { typ: 'spiel', titel: 'Super Metroid', katalog_id: offiziell.id, plattform: 'Super Nintendo' })).json;
    const eigener = (await post(anna, '/api/artikel', { typ: 'spiel', titel: 'Selbstgebautes Spiel', plattform: 'Super Nintendo' })).json; // bekommt einen eigenen privaten Eintrag
    assert.ok(eigener.katalog_id, 'eigener privater Eintrag');
    const ohne = db.prepare("INSERT INTO artikel (typ, titel, benutzer_id, bestand) VALUES ('spiel', 'Ganz ohne', (SELECT id FROM benutzer WHERE benutzername = 'anna'), 'besitz') RETURNING id").pluck().get();
    const ids = (await anna.api('/api/artikel?ohne_katalog=1')).json.map((a) => a.id).sort();
    assert.deepEqual(ids, [eigener.id, ohne].sort());
    assert.ok(!ids.includes(mitKatalog.id));
    assert.equal((await anna.api('/api/artikel')).json.length, 3);
    // Ein eigener Eintrag, der freigegeben wurde, zählt als Katalogeintrag
    db.prepare("UPDATE katalog SET status = 'freigegeben' WHERE id = ?").run(eigener.katalog_id);
    assert.deepEqual((await anna.api('/api/artikel?ohne_katalog=1')).json.map((a) => a.id), [ohne]);
    assert.ok(kontext);
  } finally { await server.stoppe(); }
});

test('Anderen Katalogeintrag wählen: Verknüpfung, Ausgabe zurück, Barcode-Zuordnung, ungenutzter eigener Eintrag wird gelöscht', async () => {
  const server = await starteTestServer();
  try {
    const { db, kontext } = server;
    const chef = await server.registriere('chef');
    const anna = await server.registriere('anna');
    const bernd = await server.registriere('bernd');
    const idVon = (n) => db.prepare('SELECT id FROM benutzer WHERE benutzername = ?').pluck().get(n);
    const richtig = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Zelda Link to the Past', plattformen: ['Super Nintendo'], veroeffentlichen: true })).json;
    const v = db.prepare("INSERT INTO katalog_varianten (katalog_id, bezeichnung, status) VALUES (?, 'Alt', 'freigegeben') RETURNING id").pluck().get(richtig.id);
    const zuordnungen = (code) => db.prepare('SELECT katalog_id, benutzer_id FROM barcode_zuordnungen WHERE code = ? ORDER BY benutzer_id, katalog_id').all(code);

    // Exemplar mit Barcode und eigenem privatem Eintrag
    const artikel = (await post(anna, '/api/artikel', { typ: 'spiel', titel: 'Zelda LttP', barcode: '4902370500001', plattform: 'Super Nintendo' })).json;
    const privat = artikel.katalog_id;
    assert.equal(db.prepare('SELECT status FROM katalog WHERE id = ?').pluck().get(privat), 'privat');
    assert.deepEqual(zuordnungen('4902370500001'), [{ katalog_id: privat, benutzer_id: idVon('anna') }]);
    db.prepare('UPDATE artikel SET variante_id = NULL WHERE id = ?').run(artikel.id);
    // Fremde Zuordnung desselben Codes bleibt
    kontext.katalog.verknuepfeBarcode('4902370500001', richtig.id, idVon('bernd'));

    // Auswahl: unbekannt / nicht sichtbar → Fehler
    assert.equal((await post(anna, `/api/artikel/${artikel.id}/katalog`, { katalog_id: 99999 })).status, 400);
    assert.equal((await post(anna, `/api/artikel/${artikel.id}/katalog`, {})).status, 400);
    assert.equal((await post(bernd, `/api/artikel/${artikel.id}/katalog`, { katalog_id: richtig.id })).status, 404, 'nur eigene Exemplare');
    const privatBernd = (await post(bernd, '/api/artikel', { typ: 'spiel', titel: 'Berndiges', plattform: 'Super Nintendo' })).json.katalog_id;
    assert.equal((await post(anna, `/api/artikel/${artikel.id}/katalog`, { katalog_id: privatBernd })).status, 400, 'fremder privater Eintrag nicht sichtbar');

    // Wechsel
    db.prepare('UPDATE artikel SET variante_id = ? WHERE id = ?').run(v, artikel.id);
    const r = await post(anna, `/api/artikel/${artikel.id}/katalog`, { katalog_id: richtig.id });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.artikel.katalog_id, richtig.id);
    assert.equal(r.json.artikel.variante_id, null, 'Ausgabe zurückgesetzt');
    assert.equal(r.json.artikel.titel, 'Zelda LttP', 'eigene Angaben bleiben');
    assert.equal(r.json.eigener_eintrag_geloescht, true);
    assert.equal(db.prepare('SELECT 1 FROM katalog WHERE id = ?').get(privat), undefined, 'ungenutzter privater Eintrag gelöscht');
    assert.deepEqual(zuordnungen('4902370500001'), [{ katalog_id: richtig.id, benutzer_id: idVon('anna') }, { katalog_id: richtig.id, benutzer_id: idVon('bernd') }]);
    assert.equal((await anna.api('/api/artikel?ohne_katalog=1')).json.length, 0);

    // Erneut dasselbe: nichts passiert; ein anderer Eintrag mit Verwendung bleibt erhalten
    assert.equal((await post(anna, `/api/artikel/${artikel.id}/katalog`, { katalog_id: richtig.id })).json.eigener_eintrag_geloescht, false);
    const zweites = (await post(anna, '/api/artikel', { typ: 'spiel', titel: 'Noch eins', plattform: 'Super Nintendo' })).json;
    const zweitesPrivat = zweites.katalog_id;
    const drittes = (await post(anna, '/api/artikel', { typ: 'spiel', titel: 'Noch eins', katalog_id: zweitesPrivat, plattform: 'Super Nintendo' })).json;
    const w = await post(anna, `/api/artikel/${zweites.id}/katalog`, { katalog_id: richtig.id });
    assert.equal(w.json.eigener_eintrag_geloescht, false, 'ein anderes Exemplar nutzt den Eintrag noch');
    assert.ok(db.prepare('SELECT 1 FROM katalog WHERE id = ?').get(zweitesPrivat));
    assert.ok(drittes);

    // Freigegebene Einträge werden nie gelöscht
    const frei = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Freigegeben', veroeffentlichen: true })).json;
    const x = (await post(chef, '/api/artikel', { typ: 'spiel', titel: 'Freigegeben', katalog_id: frei.id, plattform: 'Super Nintendo' })).json;
    assert.equal((await post(chef, `/api/artikel/${x.id}/katalog`, { katalog_id: richtig.id })).json.eigener_eintrag_geloescht, false);
    assert.ok(db.prepare('SELECT 1 FROM katalog WHERE id = ?').get(frei.id));
  } finally { await server.stoppe(); }
});

test('Normales Bearbeiten mit anderem katalog_id entfernt die alte eigene Barcode-Zuordnung', async () => {
  const server = await starteTestServer();
  try {
    const { db, kontext } = server;
    const chef = await server.registriere('chef');
    const anna = await server.registriere('anna');
    const bernd = await server.registriere('bernd');
    const idVon = (n) => db.prepare('SELECT id FROM benutzer WHERE benutzername = ?').pluck().get(n);
    const alt = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Alter Treffer', veroeffentlichen: true })).json;
    const neu = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Neuer Treffer', veroeffentlichen: true })).json;
    const artikel = (await post(anna, '/api/artikel', { typ: 'spiel', titel: 'Spiel', katalog_id: alt.id, barcode: '0012345678905', plattform: 'Game Boy' })).json;
    kontext.katalog.verknuepfeBarcode('0012345678905', alt.id, idVon('bernd'));
    const zeilen = () => db.prepare('SELECT katalog_id, benutzer_id FROM barcode_zuordnungen WHERE code = ? ORDER BY benutzer_id').all('0012345678905');
    assert.deepEqual(zeilen(), [{ katalog_id: alt.id, benutzer_id: idVon('anna') }, { katalog_id: alt.id, benutzer_id: idVon('bernd') }]);
    assert.equal((await put(anna, `/api/artikel/${artikel.id}`, { katalog_id: neu.id })).status, 200);
    assert.deepEqual(zeilen(), [{ katalog_id: neu.id, benutzer_id: idVon('anna') }, { katalog_id: alt.id, benutzer_id: idVon('bernd') }]);
    // Ohne Änderung des Katalogeintrags bleibt alles
    assert.equal((await put(anna, `/api/artikel/${artikel.id}`, { notizen: 'x', katalog_id: neu.id })).status, 200);
    assert.equal(zeilen().length, 2);
    assert.ok(bernd);
  } finally { await server.stoppe(); }
});

test('Umbenennen: der bisherige Titel steht in weitere_titel, wird gesucht und auf der Katalogseite genannt', async () => {
  const server = await starteTestServer();
  try {
    const { db, kontext } = server;
    const chef = await server.registriere('chef');
    const eintrag = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Tamriel Unlimited', plattformen: ['PlayStation 4'], veroeffentlichen: true })).json;
    assert.equal(db.prepare('SELECT weitere_titel FROM katalog WHERE id = ?').pluck().get(eintrag.id), null);
    // Moderation benennt um
    const r = await put(chef, `/api/katalog/${eintrag.id}`, { typ: 'spiel', titel: 'The Elder Scrolls Online', plattformen: ['PlayStation 4'] });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(JSON.parse(db.prepare('SELECT weitere_titel FROM katalog WHERE id = ?').pluck().get(eintrag.id)), ['Tamriel Unlimited']);
    // Suche findet beide Titel
    for (const q of ['Tamriel Unlimited', 'tamriel', 'Elder Scrolls']) {
      assert.deepEqual((await chef.api(`/api/katalog/suche?q=${encodeURIComponent(q)}`)).json.lokal.map((e) => e.id), [eintrag.id], q);
    }
    // Tippfehler im früheren Titel
    assert.deepEqual(kontext.katalog.sucheLokal('Tamrel Unlimitd', 'spiel', { id: 0 }).map((e) => e.id), [eintrag.id]);
    // Katalogseite
    const seite = (await chef.api(`/api/katalog-seite/${eintrag.id}`)).json;
    assert.deepEqual(seite.eintrag.weitere_titel, ['Tamriel Unlimited']);
    // Weitere Umbenennung: neuester zuerst, kein Doppeltes, aktueller Titel nie in der Liste, Rückbenennung räumt auf
    await put(chef, `/api/katalog/${eintrag.id}`, { typ: 'spiel', titel: 'ESO', plattformen: ['PlayStation 4'] });
    assert.deepEqual(JSON.parse(db.prepare('SELECT weitere_titel FROM katalog WHERE id = ?').pluck().get(eintrag.id)), ['The Elder Scrolls Online', 'Tamriel Unlimited']);
    await put(chef, `/api/katalog/${eintrag.id}`, { typ: 'spiel', titel: 'Tamriel Unlimited', plattformen: ['PlayStation 4'] });
    assert.deepEqual(JSON.parse(db.prepare('SELECT weitere_titel FROM katalog WHERE id = ?').pluck().get(eintrag.id)), ['ESO', 'The Elder Scrolls Online']);
    // Gleicher Titel (nur Groß-/Kleinschreibung der Bearbeitung ohne Änderung): nichts Neues
    await put(chef, `/api/katalog/${eintrag.id}`, { typ: 'spiel', titel: 'Tamriel Unlimited', plattformen: ['PlayStation 4'] });
    assert.deepEqual(JSON.parse(db.prepare('SELECT weitere_titel FROM katalog WHERE id = ?').pluck().get(eintrag.id)), ['ESO', 'The Elder Scrolls Online']);
    // Import (speichere) mit neuem Titel merkt sich den alten ebenfalls
    const igdb = kontext.katalog.speichere({ quelle: 'igdb', externe_id: 'game:4711', typ: 'spiel', titel: 'Erster Titel', plattformen: ['PlayStation 4'] });
    kontext.katalog.speichere({ quelle: 'igdb', externe_id: 'game:4711', typ: 'spiel', titel: 'Zweiter Titel', plattformen: ['PlayStation 4'] });
    assert.deepEqual(JSON.parse(db.prepare('SELECT weitere_titel FROM katalog WHERE id = ?').pluck().get(igdb.id)), ['Erster Titel']);
  } finally { await server.stoppe(); }
});

test('Anderer Katalogeintrag: Fotos des Exemplars ziehen mit, Freigegebenes wird erneut geprüft, Zurückgebliebenes holt die Migration nach', async () => {
  const server = await starteTestServer();
  try {
    const { db, kontext } = server;
    const chef = await server.registriere('chef');
    const anna = await server.registriere('anna');
    const idVon = (n) => db.prepare('SELECT id FROM benutzer WHERE benutzername = ?').pluck().get(n);
    const eintrag = async (titel) => (await post(chef, '/api/katalog', { typ: 'spiel', titel, veroeffentlichen: true })).json.id;
    const [alt, neu, dritter] = [await eintrag('Feuerkelch GBA'), await eintrag('Feuerkelch GC'), await eintrag('Ganz anderes')];
    const exemplar = async (c, katalogId) => (await post(c, '/api/artikel', { typ: 'spiel', titel: 'Feuerkelch', katalog_id: katalogId, plattform: 'Nintendo GameCube', region: 'pal_de' })).json.id;
    let nr = 0;
    const foto = (wer, artikelId, sichtbarkeit = 'freigegeben', region = 'pal_de') => db.prepare(`INSERT INTO medien
      (katalog_id, benutzer_id, artikel_id, art, sichtbarkeit, oeffentlich_erlaubt, oeffentlich, region, datei, mime, groesse)
      VALUES (?, ?, ?, 'foto_vorne', ?, 1, ?, ?, ?, 'image/webp', 1) RETURNING id`).pluck()
      .get(alt, idVon(wer), artikelId, sichtbarkeit, sichtbarkeit === 'freigegeben' ? 1 : 0, region, `w${nr += 1}.webp`);
    const stand = (id) => db.prepare('SELECT katalog_id, artikel_id, sichtbarkeit, oeffentlich FROM medien WHERE id = ?').get(id);
    const gemeldet = [];
    kontext.erweiterungen.an('medien.eingereicht', (id) => gemeldet.push(id));

    // Zwei Exemplare: nur die Fotos des gewechselten ziehen um; ohne Zuordnung bleibt es mehrdeutig
    const a1 = await exemplar(anna, alt);
    const a2 = await exemplar(anna, alt);
    const [frei, privat, anderes, ohne, fremd] = [foto('anna', a1), foto('anna', a1, 'privat'), foto('anna', a2), foto('anna', null), foto('chef', null)];
    assert.equal((await post(anna, `/api/artikel/${a1}/katalog`, { katalog_id: neu })).status, 200);
    assert.deepEqual(stand(frei), { katalog_id: neu, artikel_id: a1, sichtbarkeit: 'eingereicht', oeffentlich: 0 }, 'am neuen Eintrag erneut prüfen');
    assert.deepEqual(stand(privat), { katalog_id: neu, artikel_id: a1, sichtbarkeit: 'privat', oeffentlich: 0 });
    for (const id of [anderes, ohne, fremd]) assert.equal(stand(id).katalog_id, alt);
    assert.deepEqual(gemeldet, [frei]);

    // Letztes Exemplar über das Formular: auch ältere Fotos ohne Zuordnung, aber keine einer anderen Region
    const britisch = foto('anna', null, 'privat', 'pal_uk');
    assert.equal((await put(anna, `/api/artikel/${a2}`, { katalog_id: neu })).status, 200);
    assert.deepEqual([anderes, ohne, britisch, fremd].map((id) => stand(id).katalog_id), [neu, neu, alt, alt]);
    assert.equal(stand(ohne).artikel_id, a2);

    // Moderation: eigene freigegebene Fotos bleiben freigegeben
    const c1 = await exemplar(chef, alt);
    const cf = foto('chef', c1);
    await post(chef, `/api/artikel/${c1}/katalog`, { katalog_id: dritter });
    assert.deepEqual(stand(cf), { katalog_id: dritter, artikel_id: c1, sichtbarkeit: 'freigegeben', oeffentlich: 1 });

    // Früher zurückgebliebene Fotos: letzte Migration noch einmal
    const { fotosNachziehen } = await import('../server/db.js');
    const [liegen, chefLiegen] = [foto('anna', a1), foto('chef', c1)];
    fotosNachziehen(db);
    assert.deepEqual(stand(liegen), { katalog_id: neu, artikel_id: a1, sichtbarkeit: 'eingereicht', oeffentlich: 0 });
    assert.deepEqual(stand(chefLiegen), { katalog_id: dritter, artikel_id: c1, sichtbarkeit: 'freigegeben', oeffentlich: 1 });
    assert.equal(stand(britisch).katalog_id, alt);
  } finally { await server.stoppe(); }
});

test('Fassung nachträglich eingetragen: Fotos des Exemplars ziehen mit, eigene Angaben am Foto bleiben', async () => {
  const server = await starteTestServer();
  try {
    const { db } = server;
    const { fotoFassungNachtragen } = await import('../server/db.js');
    const chef = await server.registriere('chef');
    const anna = await server.registriere('anna');
    const k = (await post(chef, '/api/katalog', { typ: 'spiel', titel: 'Agents of Mayhem', veroeffentlichen: true })).json.id;
    const exemplar = async (c) => (await post(c, '/api/artikel', { typ: 'spiel', titel: 'Agents', katalog_id: k, plattform: 'PlayStation 4' })).json.id;
    let nr = 0;
    const foto = (wer, artikelId, sichtbarkeit, edition = null) => db.prepare(`INSERT INTO medien
      (katalog_id, benutzer_id, artikel_id, art, sichtbarkeit, oeffentlich_erlaubt, oeffentlich, edition, datei, mime, groesse)
      VALUES (?, (SELECT id FROM benutzer WHERE benutzername = ?), ?, 'foto_vorne', ?, 1, ?, ?, ?, 'image/webp', 1) RETURNING id`).pluck()
      .get(k, wer, artikelId, sichtbarkeit, sichtbarkeit === 'freigegeben' ? 1 : 0, edition, `e${nr += 1}.webp`);
    const stand = (id) => { const m = db.prepare('SELECT edition, sichtbarkeit, oeffentlich FROM medien WHERE id = ?').get(id); return [m.edition, m.sichtbarkeit, m.oeffentlich]; };

    const a = await exemplar(anna);
    const [frei, privat, eigen] = [foto('anna', a, 'freigegeben'), foto('anna', a, 'privat'), foto('anna', a, 'privat', 'Platinum')];
    assert.equal((await put(anna, `/api/artikel/${a}`, { edition: 'Day One Edition' })).status, 200);
    assert.deepEqual(stand(frei), ['Day One Edition', 'eingereicht', 0], 'freier Text am freigegebenen Foto: erneut prüfen');
    assert.deepEqual(stand(privat), ['Day One Edition', 'privat', 0]);
    assert.deepEqual(stand(eigen), ['Platinum', 'privat', 0]);
    await put(anna, `/api/artikel/${a}`, { edition: '' });
    assert.equal(stand(privat)[0], null);

    const c = await exemplar(chef);
    const cf = foto('chef', c, 'freigegeben');
    await put(chef, `/api/artikel/${c}`, { edition: 'Day One Edition' });
    assert.deepEqual(stand(cf), ['Day One Edition', 'freigegeben', 1], 'Moderation: bleibt freigegeben');

    // Bestand: Fotos ohne Fassung nachtragen, außer freigegebene normaler Benutzer
    db.prepare("UPDATE artikel SET edition = 'Day One Edition' WHERE id = ?").run(a);
    db.prepare('UPDATE medien SET edition = NULL').run();
    db.prepare("UPDATE medien SET sichtbarkeit = 'freigegeben' WHERE id = ?").run(frei);
    fotoFassungNachtragen(db);
    assert.deepEqual([frei, privat, cf].map((id) => stand(id)[0]), [null, 'Day One Edition', 'Day One Edition']);
  } finally { await server.stoppe(); }
});
