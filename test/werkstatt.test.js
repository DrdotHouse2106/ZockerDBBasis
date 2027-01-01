// Werkstatt: offene Defekte im Wartungsverlauf, „behoben“ wird zur Reparatur, fehlende Beilagen bei Konsolen, Übersicht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starteTestServer } from './hilfen.js';

test('Werkstatt: Defekt eintragen, beheben, fehlende Beilagen und letzte Arbeiten', async () => {
  const server = await starteTestServer();
  try {
    const anna = await server.registriere('anna');
    const bernd = await server.registriere('bernd');
    const lege = (daten) => anna.api('/api/artikel', { methode: 'POST', daten: { plattform: 'PlayStation 2', ...daten } });
    const ps2 = (await lege({ typ: 'konsole', titel: 'PlayStation 2 Fat', beilagen: { netzteil: true, kabel: false, controller: 'ohne' } })).json;
    const ohneCheckliste = (await lege({ typ: 'konsole', titel: 'PlayStation 2 Slim' })).json;
    const neu = (id, daten) => anna.api(`/api/artikel/${id}/wartung`, { methode: 'POST', daten });

    assert.equal((await neu(ps2.id, { art: 'defekt' })).status, 400, 'Defekt ohne Beschreibung');
    let info = (await neu(ps2.id, { art: 'defekt', notiz: 'Laser liest keine CDs', teil: 'Laser KHM-430' })).json;
    await neu(ps2.id, { art: 'reinigung', datum: '2026-01' });
    assert.equal(info.eintraege[0].offen, true);
    assert.equal(info.eintraege[0].teil, 'Laser KHM-430');
    assert.equal(info.suchbasis, 'PlayStation 2');

    let w = (await anna.api('/api/artikel/werkstatt')).json;
    assert.deepEqual(w.offen.map((z) => [z.titel, z.notiz]), [['PlayStation 2 Fat', 'Laser liest keine CDs']]);
    assert.deepEqual(w.fehlend.map((z) => [z.titel, z.fehlt]), [['PlayStation 2 Fat', ['AV-/HDMI-Kabel']]], 'Controller „gab es nicht“, Slim ohne Checkliste');
    assert.deepEqual(w.erledigt.map((z) => z.art), ['reinigung']);
    assert.deepEqual((await bernd.api('/api/artikel/werkstatt')).json, { offen: [], fehlend: [], erledigt: [] }, 'nur eigene');

    // Fremde dürfen nicht beheben; behoben wird zum normalen Eintrag
    const defekt = w.offen[0].id;
    assert.equal((await bernd.api(`/api/artikel/wartung/${defekt}/behoben`, { methode: 'POST', daten: {} })).status, 404);
    assert.equal((await anna.api(`/api/artikel/wartung/${defekt}/behoben`, { methode: 'POST', daten: { art: 'defekt' } })).status, 400);
    info = (await anna.api(`/api/artikel/wartung/${defekt}/behoben`, { methode: 'POST', daten: { art: 'laufwerk', notiz: 'Laser getauscht', datum: '2026-11-20' } })).json;
    const behoben = info.eintraege.find((e) => e.id === defekt);
    assert.deepEqual([behoben.offen, behoben.art, behoben.datum, behoben.notiz], [false, 'laufwerk', '2026-11-20', 'Laser liest keine CDs – Laser getauscht']);
    assert.equal((await anna.api(`/api/artikel/wartung/${defekt}/behoben`, { methode: 'POST', daten: {} })).status, 404, 'schon behoben');
    w = (await anna.api('/api/artikel/werkstatt')).json;
    assert.equal(w.offen.length, 0);
    assert.deepEqual(w.erledigt.map((z) => z.art), ['laufwerk', 'reinigung']);
    void ohneCheckliste;
  } finally {
    await server.stoppe();
  }
});
