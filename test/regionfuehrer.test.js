// PAL-Führer: Jede Antwort führt zu einer vorhandenen Frage oder zu einer gültigen Region – keine Sackgassen, keine Schleifen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALLE_FRAGEN, ersteFrage, frageVon } from '../shared/regionfuehrer.js';
import { REGIONEN } from '../shared/konstanten.js';

const regionen = new Set(REGIONEN.map((r) => r.value));

test('PAL-Führer: alle Wege enden bei einer gültigen Region oder dem Hinweis auf die Produktnummer', () => {
  for (const [schluessel, frage] of Object.entries(ALLE_FRAGEN)) {
    assert.ok(frage.frage && frage.antworten.length >= 2, schluessel);
    for (const a of frage.antworten) {
      if (a.weiter) assert.ok(frageVon(a.weiter), `${schluessel}: ${a.text} → ${a.weiter}`);
      else if (a.region) { assert.ok(regionen.has(a.region), `${schluessel}: ${a.region}`); assert.ok(a.grund, `${schluessel}: Begründung fehlt`); }
      else assert.equal(a.ende, 'nummer', `${schluessel}: ${a.text}`);
    }
  }
  // Keine Schleifen: von jeder Startfrage aus höchstens 4 Fragen tief
  const tiefe = (id, n = 1) => { assert.ok(n <= 4, `zu tief bei ${id}`); for (const a of frageVon(id).antworten) if (a.weiter) tiefe(a.weiter, n + 1); };
  for (const typ of ['spiel', 'konsole', 'zubehoer', 'merch']) tiefe(ersteFrage(typ));
});

test('PAL-Führer: typische Wege', () => {
  const antwort = (id, anfang) => frageVon(id).antworten.find((a) => a.text.startsWith(anfang));
  assert.equal(antwort('spiel', 'USK').region, 'pal_de');
  assert.equal(antwort('spiel', 'PEGI').weiter, 'sprache');
  assert.equal(antwort('sprache', 'Nur Englisch').region, 'pal_uk');
  assert.equal(antwort('sprache', 'Nur Deutsch').region, 'pal_at', 'PEGI und nur Deutsch: Österreich/Schweiz');
  assert.equal(antwort('sprache_alt', 'Nur Deutsch').region, 'pal_de', 'ohne Kennzeichen und nur Deutsch: deutsche Fassung');
  assert.equal(ersteFrage('konsole'), 'geraet');
  assert.equal(antwort('geraet', 'Britischer').region, 'pal_uk');
});
