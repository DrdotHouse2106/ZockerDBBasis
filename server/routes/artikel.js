import fs from 'node:fs';
import path from 'node:path';
import { exemplarCoverSql, fotoDateiSql } from '../services/cover.js';
import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { pruefeArtikel, ValidierungsFehler } from '../services/validierung.js';
import { speichereEinheitlich } from '../services/medien.js';
import { sprachBedingung, normSprachen } from '../../shared/sprachen.js';
import { regionUmfang, bestandFuerVollstaendigkeit } from '../../shared/konstanten.js';
import { zustandFehltSql } from '../services/zustandserinnerung.js';
import { suchWoerter, woerterBedingung, unscharfePassung } from '../services/suchwoerter.js';

const SORTIERUNGEN = {
  neueste: 'a.erstellt_am DESC, a.id DESC',
  titel: 'a.titel COLLATE NOCASE ASC',
  plattform: 'p.hersteller, p.erscheinungsjahr, a.plattform COLLATE NOCASE ASC, a.titel COLLATE NOCASE ASC',
  preis: 'a.kaufpreis IS NULL, a.kaufpreis DESC',
  kaufdatum: 'a.kaufdatum IS NULL, a.kaufdatum DESC',
  marktwert: 'a.marktwert IS NULL, a.marktwert DESC',
};

const ERLAUBTE_BILDTYPEN = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

const FELDER = [
  'typ', 'titel', 'plattform', 'katalog_id', 'barcode', 'cover_url', 'zustand', 'vollstaendigkeit', 'region',
  'farbe', 'edition', 'modellnummer', 'seriennummer', 'notizen', 'kaufpreis', 'kaufdatum', 'anzahl', 'marktwert',
  'plattform_id', 'variante_id', 'herkunft', 'konvolut_id', 'bestand', 'abgang_am', 'verkaufspreis', 'digital_quelle', 'spielstatus', 'durchgespielt_am', 'spielzeit_minuten',
  'lagerort_ort', 'lagerort_regal', 'lagerort_fach', 'beilagen', 'seriennummer_ovp', 'privat', 'zustand_ovp',
  'neupreis', 'erstkauf_datum', 'erstkauf_quelle', 'kauf_quelle', 'beilagen_notiz', 'drucknummer', 'zustand_inlay', 'inlay_maengel',
  'merch_kategorie', 'spiel_katalog_id', 'barcode2',
];

export function artikelZuObjekt(zeile) {
  if (!zeile) return null;
  let beilagen = null;
  try { beilagen = zeile.beilagen ? JSON.parse(zeile.beilagen) : null; } catch { /* ungültig – leer lassen */ }
  let varianteLieferumfang = null;
  try { varianteLieferumfang = zeile.variante_lieferumfang ? JSON.parse(zeile.variante_lieferumfang) : null; } catch { /* leer */ }
  return {
    ...zeile,
    beilagen,
    ...('variante_lieferumfang' in zeile ? { variante_lieferumfang: varianteLieferumfang } : {}),
    ...('katalog_sprachen' in zeile ? { katalog_sprachen: normSprachen(zeile.katalog_sprachen) } : {}),
    bild_url: zeile.bild_datei ? `/api/dateien/${zeile.bild_datei}` : zeile.cover_url || zeile.katalog_cover_url || null,
  };
}

export function artikelRouter({ db, katalog, konfiguration, dateien, plattformen, speicher, erweiterungen, zentrale, konvolute, verleih, wartung }) {
  const router = Router();

  const upload = () => multer({
    storage: multer.diskStorage({
      destination: dateien.verzeichnis,
      filename: (_req, datei, cb) => cb(null, `${crypto.randomUUID()}${ERLAUBTE_BILDTYPEN[datei.mimetype]}`),
    }),
    limits: { fileSize: konfiguration.maxUploadMb * 1024 * 1024, files: 1 },
    fileFilter: (_req, datei, cb) => cb(null, Boolean(ERLAUBTE_BILDTYPEN[datei.mimetype])),
  });
  const einzeldatei = (feld) => (req, res, next) => upload().single(feld)(req, res, next);

  // Spalten der wortweisen Suche in der Sammlung
  const SUCH_SPALTEN = ['a.titel', 'k.titel', 'a.plattform', 'p.kurz', 'a.edition', 'a.farbe', 'sk.titel', 'ser.name', 'ser_ue.name', 'v.bezeichnung',
    'a.lagerort_ort', 'a.lagerort_regal', 'a.lagerort_fach'];
  const basisAbfrage = `
    SELECT a.*, ${exemplarCoverSql('a', 'k')} AS katalog_cover_url, k.erscheinungsjahr, k.sprachen AS katalog_sprachen, k.quelle AS katalog_quelle, k.status AS katalog_status,
           k.titel AS katalog_titel, p.kurz AS plattform_kurz, p.hersteller AS plattform_hersteller, sk.titel AS spiel_titel, v.bezeichnung AS variante_bezeichnung, v.lieferumfang AS variante_lieferumfang, kv.name AS konvolut_name,
           vl.id AS verleih_id, vl.an_name AS verliehen_an, vl.seit AS verliehen_seit, vl.rueckgabe_geplant, vl.bestaetigung AS verleih_bestaetigung,
           k.serie_id, k.serien_nummer, ser.name AS serie_name, ser.nummer_praefix AS serie_praefix, COALESCE(ser.merch_kategorie, ser_ue.merch_kategorie) AS serie_merch_kategorie, ser_ue.name AS serie_ueber_name
    FROM artikel a LEFT JOIN katalog k ON k.id = a.katalog_id LEFT JOIN plattformen p ON p.id = a.plattform_id
    LEFT JOIN serien ser ON ser.id = k.serie_id LEFT JOIN serien ser_ue ON ser_ue.id = ser.ueber_id
    LEFT JOIN katalog sk ON sk.id = a.spiel_katalog_id
    LEFT JOIN katalog_varianten v ON v.id = a.variante_id LEFT JOIN konvolute kv ON kv.id = a.konvolut_id
    LEFT JOIN verleihungen vl ON vl.artikel_id = a.id AND vl.zurueck_am IS NULL`;
  const perId = db.prepare(`${basisAbfrage} WHERE a.id = ? AND a.benutzer_id = ?`);
  const einfuegen = db.prepare(
    `INSERT INTO artikel (benutzer_id, ${FELDER.join(', ')}) VALUES (@benutzer_id, ${FELDER.map((f) => `@${f}`).join(', ')}) RETURNING id`,
  );
  const loeschen = db.prepare('DELETE FROM artikel WHERE id = ?');
  const bildEntfernen = (datei) => dateien.loesche(datei);

  function holeOder404(req, res) {
    const artikel = perId.get(Number(req.params.id), req.benutzer.id);
    if (!artikel) res.status(404).json({ fehler: 'Artikel nicht gefunden.' });
    return artikel;
  }

  // Katalogeintrag muss für den Benutzer sichtbar sein (freigegeben oder eigener).
  function pruefeKatalog(katalogId, req) {
    if (katalogId && !katalog.holeSichtbar(katalogId, req.benutzer)) {
      throw new ValidierungsFehler({ katalog_id: 'Der verknüpfte Katalogeintrag existiert nicht.' });
    }
  }

  // Merch „gehört zu“: Katalogeintrag eines Spiels, der für den Benutzer sichtbar ist
  function pruefeSpielKatalog(id, req) {
    if (!id) return;
    const e = katalog.holeSichtbar(id, req.benutzer);
    if (!e || e.typ !== 'spiel') throw new ValidierungsFehler({ spiel_katalog_id: 'Bitte ein Spiel aus dem Katalog wählen.' });
  }

  // Plattform: feste Auswahl (plattform_id) oder Freitext, der den Stammdaten zugeordnet wird.
  function loesePlattform(daten) {
    if (daten.plattform_id) {
      const p = plattformen.hole(daten.plattform_id);
      if (!p) throw new ValidierungsFehler({ plattform_id: 'Unbekannte Plattform.' });
      daten.plattform = p.name;
    } else if (daten.plattform) {
      const p = plattformen.zuordnen(daten.plattform);
      if (p) Object.assign(daten, { plattform_id: p.id, plattform: p.name });
      else daten.plattform_id = null;
    } else if ('plattform_id' in daten || 'plattform' in daten) {
      Object.assign(daten, { plattform_id: null, plattform: null });
    }
  }

  // Variante muss zum Katalogeintrag gehören und sichtbar sein.
  function pruefeVariante(varianteId, katalogId, req) {
    if (!varianteId) return;
    const v = db.prepare('SELECT * FROM katalog_varianten WHERE id = ?').get(varianteId);
    const sichtbar = v && (v.status === 'freigegeben' || v.erstellt_von === req.benutzer.id);
    if (!sichtbar || v.katalog_id !== katalogId) throw new ValidierungsFehler({ variante_id: 'Diese Variante passt nicht zum Katalogeintrag.' });
  }

  router.get('/', (req, res) => {
    const bedingungen = ['a.benutzer_id = @benutzer_id'];
    const parameter = { benutzer_id: req.benutzer.id };
    // Standard: nur, was man besitzt; „bestand=verkauft|abgegeben|weg|alle“ zeigt die übrigen
    const bestand = String(req.query.bestand ?? 'besitz');
    if (bestand === 'weg') bedingungen.push("a.bestand IN ('verkauft', 'abgegeben')");
    else if (bestand !== 'alle') {
      bedingungen.push('a.bestand = @bestand');
      parameter.bestand = ['besitz', 'verkauft', 'abgegeben', 'digital', 'verpackung'].includes(bestand) ? bestand : 'besitz';
    }
    const { typ, q, plattform, region, zustand, vollstaendigkeit, herkunft } = req.query;
    if (typeof req.query.merch_kategorie === 'string' && req.query.merch_kategorie) {
      bedingungen.push('a.merch_kategorie = @merch_kategorie');
      parameter.merch_kategorie = req.query.merch_kategorie;
    }
    if (req.query.ohne_preis === '1') bedingungen.push('a.kaufpreis IS NULL');
    // Figurenserie (auch eine Hauptserie mit allen Unterserien)
    const serieId = Number(req.query.serie_id);
    if (Number.isInteger(serieId) && serieId > 0) {
      bedingungen.push('k.serie_id IN (SELECT id FROM serien WHERE id = @serie_id OR ueber_id = @serie_id)');
      parameter.serie_id = serieId;
    }
    // Ohne Katalogeintrag: nicht verknüpft oder nur mit dem eigenen, privaten Eintrag (dem keiner aus dem Katalog zugeordnet wurde)
    if (req.query.ohne_katalog === '1') bedingungen.push("(a.katalog_id IS NULL OR (k.quelle = 'eigen' AND k.status = 'privat'))");
    if (req.query.verliehen === '1') bedingungen.push('vl.id IS NOT NULL');
    const konvolutId = Number(req.query.konvolut_id);
    if (Number.isInteger(konvolutId) && konvolutId > 0) {
      bedingungen.push('a.konvolut_id = @konvolut_id');
      parameter.konvolut_id = konvolutId;
    }
    const plattformId = Number(req.query.plattform_id);
    if (Number.isInteger(plattformId) && plattformId > 0) {
      bedingungen.push('a.plattform_id = @plattform_id');
      parameter.plattform_id = plattformId;
    }
    const { spielstatus } = req.query;
    // Region: „PAL (EU)“ schließt die genaueren europäischen Fassungen ein
    if (typeof region === 'string' && region) {
      const umfang = regionUmfang(region);
      bedingungen.push(`a.region IN (${umfang.map((_, i) => `@region${i}`).join(', ')})`);
      umfang.forEach((r, i) => { parameter[`region${i}`] = r; });
    }
    for (const [feld, wert] of Object.entries({ typ, plattform, zustand, vollstaendigkeit, herkunft, spielstatus })) {
      if (typeof wert === 'string' && wert) {
        bedingungen.push(`a.${feld} = @${feld}`);
        parameter[feld] = wert;
      }
    }
    // Lagerort: jede Stufe einzeln filterbar; „ohne_lagerort=1“ zeigt, was noch keinen Platz hat
    for (const feld of ['lagerort_ort', 'lagerort_regal', 'lagerort_fach']) {
      const wert = req.query[feld];
      if (typeof wert === 'string' && wert) {
        bedingungen.push(`a.${feld} = @${feld} COLLATE NOCASE`);
        parameter[feld] = wert;
      }
    }
    if (req.query.ohne_lagerort === '1') bedingungen.push('a.lagerort_ort IS NULL');
    // Zustand fehlt (Disc/Modul bzw. Gerät, und Hülle/OVP – außer der Sammler hat das Feld ausgeblendet)
    if (req.query.zustand_fehlt === '1') bedingungen.push(zustandFehltSql(!(req.benutzer.ausgeblendete_felder ?? []).includes('zustand_ovp')));
    // Sprache laut IGDB am verknüpften Katalogeintrag (z. B. „de_audio“)
    const sprache = sprachBedingung(req.query.sprache, 'k.sprachen');
    if (sprache) bedingungen.push(sprache);
    // Suche: wie im Katalog wortweise (Reihenfolge, Apostrophe, Satzzeichen, römische Zahlen egal), dazu der ganze Begriff in
    // Nummern, Barcode und Notizen; findet das nichts, Tippfehler zulassen (Rückfall unten)
    let woerter = [];
    let ohneSuche = null;
    if (typeof q === 'string' && q.trim()) {
      woerter = suchWoerter(q);
      ohneSuche = [...bedingungen];
      const { sql: woerterSql, parameter: woerterParameter } = woerter.length
        ? woerterBedingung(woerter, SUCH_SPALTEN, 'sw') : { sql: '0', parameter: {} };
      Object.assign(parameter, woerterParameter);
      parameter.q = `%${q.trim().replace(/[\\%_]/g, (z) => `\\${z}`)}%`;
      // Nummern (Modell-, Druck-, Seriennummer) auch ohne Bindestrich/Leerzeichen: „CUSA24706“ findet „CUSA-24706“
      const nummer = q.toUpperCase().replace(/[-\s/]/g, '').replace(/[\\%_]/g, (z) => `\\${z}`);
      parameter.qn = nummer.length >= 4 ? `%${nummer}%` : '\u0000';
      const normiert = (f) => `upper(replace(replace(replace(COALESCE(a.${f}, ''), '-', ''), ' ', ''), '/', '')) LIKE @qn ESCAPE '\\'`;
      bedingungen.push(`(${['titel', 'plattform', 'edition', 'farbe', 'modellnummer', 'drucknummer', 'seriennummer', 'seriennummer_ovp', 'notizen', 'barcode', 'barcode2', 'lagerort_ort', 'lagerort_regal', 'lagerort_fach']
        .map((f) => `a.${f} LIKE @q ESCAPE '\\'`).join(' OR ')} OR sk.titel LIKE @q ESCAPE '\\' OR ser.name LIKE @q ESCAPE '\\' OR ser_ue.name LIKE @q ESCAPE '\\' OR ${['modellnummer', 'drucknummer', 'seriennummer', 'seriennummer_ovp'].map(normiert).join(' OR ')}
        OR (${woerterSql}))`);
    }
    const sortierung = SORTIERUNGEN[req.query.sortierung] ?? SORTIERUNGEN.neueste;
    const where = `WHERE ${bedingungen.join(' AND ')}`;
    let zeilen = db.prepare(`${basisAbfrage} ${where} ORDER BY ${sortierung}`).all(parameter);
    // Nichts gefunden: Tippfehler zulassen („Zelad“, „Assasins Creed“) – Titel, Spiel, Serie und Fassung unscharf vergleichen
    if (!zeilen.length && woerter.some((w) => w.length >= 5)) {
      const kandidaten = db.prepare(`${basisAbfrage} WHERE ${ohneSuche.join(' AND ')} ORDER BY ${sortierung}`).all(parameter);
      zeilen = kandidaten
        .map((z) => ({ z, d: unscharfePassung([z.titel, z.katalog_titel, z.spiel_titel, z.serie_name, z.serie_ueber_name, z.edition, z.plattform].filter(Boolean).join(' '), woerter) }))
        .filter((x) => x.d !== null).sort((a, b) => a.d - b.d).map((x) => x.z);
    }
    res.json(zeilen.map(artikelZuObjekt));
  });

  // Anzahl je Bestand (für Hinweise wie „23 digitale Spiele“)
  router.get('/anzahl', (req, res) => {
    const zeilen = db.prepare('SELECT bestand, COUNT(*) AS n FROM artikel WHERE benutzer_id = ? GROUP BY bestand').all(req.benutzer.id);
    res.json(Object.fromEntries(zeilen.map((z) => [z.bestand, z.n])));
  });

  // Lagerorte der eigenen Sammlung mit Anzahl (Übersicht und Vorschläge beim Eintragen)
  // Werkstatt: offene Defekte, fehlende Netzteile/Kabel/Controller und die letzten Arbeiten über alle Exemplare
  router.get('/werkstatt', (req, res) => res.json(wartung.werkstatt(req.benutzer.id)));

  router.get('/lagerorte', (req, res) => {
    res.json(db.prepare(`SELECT lagerort_ort AS ort, lagerort_regal AS regal, lagerort_fach AS fach, COUNT(*) AS anzahl, SUM(anzahl) AS stueck
      FROM artikel WHERE benutzer_id = ? AND bestand = 'besitz' AND lagerort_ort IS NOT NULL
      GROUP BY lagerort_ort COLLATE NOCASE, lagerort_regal COLLATE NOCASE, lagerort_fach COLLATE NOCASE
      ORDER BY lagerort_ort COLLATE NOCASE, lagerort_regal IS NOT NULL, lagerort_regal COLLATE NOCASE, lagerort_fach IS NOT NULL, lagerort_fach COLLATE NOCASE`)
      .all(req.benutzer.id));
  });

  // Mehreren Exemplaren auf einmal einen Lagerort geben (oder ihn entfernen: ort leer)
  router.post('/lagerort', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 2000) : [];
    if (!ids.length) throw new ValidierungsFehler({ ids: 'Bitte mindestens ein Exemplar auswählen.' });
    const daten = pruefeArtikel({ lagerort_ort: req.body?.ort, lagerort_regal: req.body?.regal, lagerort_fach: req.body?.fach }, true);
    if (!daten.lagerort_ort) Object.assign(daten, { lagerort_regal: null, lagerort_fach: null });
    const aendern = db.prepare(`UPDATE artikel SET lagerort_ort = @lagerort_ort, lagerort_regal = @lagerort_regal, lagerort_fach = @lagerort_fach,
      aktualisiert_am = datetime('now') WHERE id = @id AND benutzer_id = @benutzer_id`);
    const geaendert = db.transaction(() => ids.reduce((n, id) => n + aendern.run({ ...daten, id, benutzer_id: req.benutzer.id }).changes, 0))();
    erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    res.json({ geaendert });
  });

  // Plattformen in der eigenen Sammlung (für Filter-Chips)
  router.get('/plattformen', (req, res) => {
    const zeilen = db.prepare(`
      SELECT a.plattform_id AS id, COALESCE(p.name, a.plattform) AS plattform, p.kurz, p.hersteller, COUNT(*) AS anzahl
      FROM artikel a LEFT JOIN plattformen p ON p.id = a.plattform_id
      WHERE a.benutzer_id = ? AND a.bestand = 'besitz' AND (a.plattform IS NOT NULL OR a.plattform_id IS NOT NULL)
      GROUP BY COALESCE(a.plattform_id, a.plattform) ORDER BY p.hersteller, p.erscheinungsjahr, plattform COLLATE NOCASE`).all(req.benutzer.id);
    res.json(zeilen);
  });

  router.get('/:id', (req, res) => {
    const artikel = holeOder404(req, res);
    if (artikel) res.json(artikelZuObjekt(artikel));
  });

  /** Konvolut muss dem Benutzer gehören; Artikel darin haben die Herkunft „Konvolut“. */
  function pruefeKonvolut(daten, req) {
    if (!daten.konvolut_id) return;
    if (!db.prepare('SELECT 1 FROM konvolute WHERE id = ? AND benutzer_id = ?').get(daten.konvolut_id, req.benutzer.id)) {
      throw new ValidierungsFehler({ konvolut_id: 'Unbekanntes Konvolut.' });
    }
    daten.herkunft ??= 'konvolut';
  }

  /**
   * Merch am Katalogeintrag eines Spiels (z. B. erst „Spiel“ gewählt, dann auf „Merch“ umgestellt): Das Spiel wird zu „gehört zu“,
   * der Merch-Artikel bekommt einen eigenen Eintrag – sonst landen seine Fotos als Cover beim Spiel.
   */
  function merchVomSpielLoesen(daten, vorhanden = null) {
    const typ = daten.typ ?? vorhanden?.typ;
    const katalogId = daten.katalog_id ?? vorhanden?.katalog_id;
    if (typ !== 'merch' || !katalogId) return;
    const k = db.prepare('SELECT typ FROM katalog WHERE id = ?').get(katalogId);
    if (!k || k.typ === 'merch') return;
    if (k.typ === 'spiel' && !(daten.spiel_katalog_id ?? vorhanden?.spiel_katalog_id)) daten.spiel_katalog_id = katalogId;
    daten.katalog_id = null;
  }

  router.post('/', (req, res) => {
    const daten = pruefeArtikel(req.body);
    merchVomSpielLoesen(daten);
    pruefeKatalog(daten.katalog_id, req);
    pruefeSpielKatalog(daten.spiel_katalog_id, req);
    pruefeKonvolut(daten, req);
    loesePlattform(daten);
    pruefeVariante(daten.variante_id, daten.katalog_id, req);
    const id = db.transaction(() => {
      // Ohne Katalogeintrag: eigenen (privaten) anlegen – optional gleich zur Prüfung einreichen
      if (!daten.katalog_id) {
        daten.katalog_id = katalog.legeEigenenAn({
          typ: daten.typ, titel: daten.titel, plattformen: daten.plattform ? [daten.plattform] : [],
          cover_url: daten.cover_url?.startsWith('http') ? daten.cover_url : null,
        }, req.benutzer, { einreichen: Boolean(req.body?.katalog_einreichen), veroeffentlichen: Boolean(req.body?.katalog_veroeffentlichen) }).id;
      }
      const { id: neueId } = einfuegen.get({ ...daten, benutzer_id: req.benutzer.id });
      for (const code of [daten.barcode, daten.barcode2]) if (code) katalog.verknuepfeBarcode(code, daten.katalog_id, req.benutzer.id, daten.plattform_id, daten);
      return neueId;
    })();
    // Im Konvolut ohne eigenen Preis: Anteil am Gesamtpreis
    if (daten.konvolut_id) {
      if (daten.kaufpreis == null) db.prepare('UPDATE artikel SET kaufpreis_anteilig = 1 WHERE id = ?').run(id);
      konvolute.aufteilen(daten.konvolut_id);
    }
    if (req.body?.katalog_einreichen) {
      erweiterungen.melde('katalog.eingereicht');
      // Selbst gehostet ohne eigene Moderation: Eintrag bei zockerdb.de einreichen (im Hintergrund)
      const eintrag = katalog.holeEintrag(daten.katalog_id);
      if (!katalog.moderiert() && zentrale?.aktiv && eintrag?.quelle === 'eigen' && !eintrag.zentral_status) {
        zentrale.einreichen(eintrag).catch((e) => console.warn('[zockerdb.de]', e.message));
      }
    }
    erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    res.status(201).json(artikelZuObjekt(perId.get(id, req.benutzer.id)));
  });

  /**
   * Offline-Änderungen: Die App schickt den Stand mit, auf dem die Änderung beruht (X-Basis-Stand = aktualisiert_am).
   * Wurde der Eintrag seitdem auf dem Server geändert, gibt es 409 mit dem aktuellen Stand – der Benutzer entscheidet.
   */
  function konflikt(req, res, vorhanden) {
    const basis = req.get('x-basis-stand');
    if (!basis || !vorhanden || vorhanden.aktualisiert_am <= basis) return false;
    res.status(409).json({ fehler: 'Dieser Eintrag wurde inzwischen an anderer Stelle geändert.', code: 'konflikt', artikel: artikelZuObjekt(vorhanden) });
    return true;
  }

  router.put('/:id', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden || konflikt(req, res, vorhanden)) return;
    const daten = pruefeArtikel(req.body, true);
    // Nur die Vollständigkeit geändert: Bestand „leere Verpackung“ passend mitführen
    if (daten.vollstaendigkeit !== undefined && daten.bestand === undefined) {
      const bestand = bestandFuerVollstaendigkeit(daten.vollstaendigkeit, vorhanden.bestand);
      if (bestand !== vorhanden.bestand) daten.bestand = bestand;
    }
    merchVomSpielLoesen(daten, vorhanden);
    if (daten.katalog_id) pruefeKatalog(daten.katalog_id, req);
    pruefeSpielKatalog(daten.spiel_katalog_id, req);
    pruefeKonvolut(daten, req);
    // Selbst eingetragener Preis ist fest; leerer Preis im Konvolut = wieder Anteil am Gesamtpreis
    if (Object.hasOwn(daten, 'kaufpreis')) daten.kaufpreis_anteilig = daten.kaufpreis == null && (daten.konvolut_id ?? vorhanden.konvolut_id) ? 1 : 0;
    loesePlattform(daten);
    if (daten.variante_id) pruefeVariante(daten.variante_id, daten.katalog_id ?? vorhanden.katalog_id, req);
    const felder = Object.keys(daten);
    if (felder.length) {
      let zuPruefen = [];
      db.transaction(() => {
        // Anderer Katalogeintrag: die eigene Barcode-Zuordnung zum alten Eintrag entfällt (sonst führt der nächste Scan wieder dorthin)
        if (daten.katalog_id && vorhanden.katalog_id && daten.katalog_id !== vorhanden.katalog_id) {
          for (const code of [vorhanden.barcode, vorhanden.barcode2]) if (code) katalog.entferneBarcodeZuordnung(code, vorhanden.katalog_id, req.benutzer.id);
        }
        db.prepare(
          `UPDATE artikel SET ${felder.map((f) => `${f} = @${f}`).join(', ')}, aktualisiert_am = datetime('now') WHERE id = @id`,
        ).run({ ...daten, id: vorhanden.id });
        if (daten.katalog_id) zuPruefen = katalog.fotosMitnehmen(vorhanden, daten.katalog_id, req.benutzer);
        // Fotos tragen die Region des Exemplars (z. B. als Cover dieser Region): mitziehen, von Hand geänderte bleiben
        if (Object.hasOwn(daten, 'region') && (daten.region ?? null) !== (vorhanden.region ?? null)) {
          db.prepare('UPDATE medien SET region = ? WHERE artikel_id = ? AND region IS ?').run(daten.region ?? null, vorhanden.id, vorhanden.region ?? null);
        }
        // Ebenso die Fassung (sonst gelten die Fotos als solche der Erstauflage und fehlen in der Checkliste)
        if (Object.hasOwn(daten, 'edition')) zuPruefen = [...new Set([...zuPruefen, ...katalog.fassungAnFotos(vorhanden, daten.edition, req.benutzer)])];
        const katalogId = daten.katalog_id ?? vorhanden.katalog_id;
        const nachher = { ...vorhanden, ...daten }; // Region, Variante und Fassung lernt der Barcode mit
        for (const feld of ['barcode', 'barcode2']) {
          if (nachher[feld] && katalogId) katalog.verknuepfeBarcode(nachher[feld], katalogId, req.benutzer.id, nachher.plattform_id, nachher);
        }
      })();
      meldeFotos(zuPruefen);
    }
    for (const k of new Set([vorhanden.konvolut_id, daten.konvolut_id].filter(Boolean))) konvolute.aufteilen(k);
    res.json(artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)));
  });

  /** Mitgezogene Fotos, die am neuen Katalogeintrag erneut geprüft werden (Andockpunkt „medien.eingereicht“). */
  const meldeFotos = (ids) => {
    for (const id of ids) for (const fn of erweiterungen?.alle('medien.eingereicht') ?? []) {
      try { fn(id); } catch (e) { console.warn('[medien.eingereicht]', e.message); }
    }
  };

  /**
   * „Anderen Katalogeintrag wählen“ am eigenen Exemplar: setzt katalog_id (die Ausgabe wird zurückgesetzt), nimmt die Fotos des
   * Exemplars mit, ersetzt die eigene Barcode-Zuordnung und löscht den bisherigen eigenen privaten Eintrag, wenn ihn nichts mehr braucht.
   */
  router.post('/:id/katalog', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    const neu = Number(req.body?.katalog_id);
    if (!Number.isInteger(neu) || neu <= 0) throw new ValidierungsFehler({ katalog_id: 'Bitte einen Katalogeintrag wählen.' });
    pruefeKatalog(neu, req);
    const alt = vorhanden.katalog_id;
    let geloescht = false;
    if (neu !== alt) {
      let zuPruefen = [];
      db.transaction(() => {
        db.prepare("UPDATE artikel SET katalog_id = ?, variante_id = NULL, aktualisiert_am = datetime('now') WHERE id = ?").run(neu, vorhanden.id);
        zuPruefen = katalog.fotosMitnehmen(vorhanden, neu, req.benutzer);
        for (const code of [vorhanden.barcode, vorhanden.barcode2].filter(Boolean)) {
          if (alt) katalog.entferneBarcodeZuordnung(code, alt, req.benutzer.id);
          katalog.verknuepfeBarcode(code, neu, req.benutzer.id, vorhanden.plattform_id, { region: vorhanden.region, edition: vorhanden.edition });
        }
        if (alt) geloescht = katalog.loescheUngenutztenEigenen(alt, req.benutzer.id);
      })();
      meldeFotos(zuPruefen);
      erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    }
    res.json({ artikel: artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)), eigener_eintrag_geloescht: geloescht });
  });

  /**
   * Exemplar(e) als verkauft bzw. abgegeben markieren. Bei Anzahl > 1 und `anzahl` kleiner als der Bestand wird aufgeteilt:
   * die abgegebenen Stücke bekommen einen eigenen Eintrag (z. B. 2 von 3 verkauft). `preis` ist der Gesamterlös.
   */
  router.post('/:id/abgang', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    const neu = abgang(vorhanden, req.body ?? {});
    erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    res.json({ artikel: artikelZuObjekt(perId.get(neu, req.benutzer.id)), rest: vorhanden.id !== neu ? artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)) : null });
  });

  function abgang(vorhanden, eingabe) {
    const bestand = ['verkauft', 'abgegeben'].includes(eingabe.bestand) ? eingabe.bestand : null;
    if (!bestand) throw new ValidierungsFehler({ bestand: 'Bitte „verkauft“ oder „verschenkt/getauscht“ wählen.' });
    // Auch eine leere Hülle („Nur OVP“) kann verkauft oder weitergegeben werden
    if (!['besitz', 'verpackung'].includes(vorhanden.bestand)) throw new ValidierungsFehler({ bestand: 'Dieses Exemplar ist nicht mehr im Besitz.' });
    if (vorhanden.verleih_id) throw new ValidierungsFehler({ bestand: 'Dieses Exemplar ist gerade verliehen – bitte zuerst als zurückbekommen markieren.' });
    const anzahl = eingabe.anzahl == null || eingabe.anzahl === '' ? vorhanden.anzahl : Number(eingabe.anzahl);
    if (!Number.isInteger(anzahl) || anzahl < 1 || anzahl > vorhanden.anzahl) throw new ValidierungsFehler({ anzahl: `Bitte 1 bis ${vorhanden.anzahl} angeben.` });
    const d = pruefeArtikel({ bestand, abgang_am: eingabe.datum || new Date().toISOString().slice(0, 10), verkaufspreis: eingabe.preis }, true);
    const jeStueck = bestand === 'verkauft' && d.verkaufspreis != null ? Math.round((d.verkaufspreis / anzahl) * 100) / 100 : null;
    return db.transaction(() => {
      let id = vorhanden.id;
      if (anzahl < vorhanden.anzahl) {
        // Aufteilen: Kopie mit den abgegebenen Stücken (Foto wird nicht doppelt gespeichert – bleibt beim Rest)
        db.prepare("UPDATE artikel SET anzahl = anzahl - ?, aktualisiert_am = datetime('now') WHERE id = ?").run(anzahl, vorhanden.id);
        const felder = FELDER.filter((f) => !['anzahl', 'bestand', 'abgang_am', 'verkaufspreis'].includes(f));
        id = db.prepare(`INSERT INTO artikel (benutzer_id, ${felder.join(', ')}, kaufpreis_anteilig, anzahl, bestand, abgang_am, verkaufspreis)
          SELECT benutzer_id, ${felder.join(', ')}, kaufpreis_anteilig, ?, ?, ?, ? FROM artikel WHERE id = ? RETURNING id`)
          .get(anzahl, bestand, d.abgang_am, jeStueck, vorhanden.id).id;
      } else {
        db.prepare("UPDATE artikel SET bestand = ?, abgang_am = ?, verkaufspreis = ?, aktualisiert_am = datetime('now') WHERE id = ?")
          .run(bestand, d.abgang_am, jeStueck, vorhanden.id);
      }
      return id;
    })();
  }

  // Leihliste: Exemplar verleihen und Verlauf
  router.post('/:id/verleihen', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    verleih.verleihe(req.benutzer, vorhanden, req.body ?? {});
    res.status(201).json(artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)));
  });
  router.get('/:id/verleihungen', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (vorhanden) res.json(verleih.verlauf(vorhanden.id));
  });

  // Zustand & Wartung: Verlauf, passende Wartungsarten, Batterie-Hinweis
  router.get('/:id/wartung', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (vorhanden) res.json(wartung.info(vorhanden));
  });
  router.post('/:id/wartung', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    wartung.fuegeHinzu(req.benutzer.id, vorhanden, req.body ?? {});
    erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    res.status(201).json(wartung.info(vorhanden));
  });
  router.post('/wartung/:wid/behoben', (req, res) => {
    const artikelId = wartung.behebe(req.benutzer.id, req.params.wid, req.body ?? {});
    if (!artikelId) return res.status(404).json({ fehler: 'Offener Defekt nicht gefunden.' });
    erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    res.json(wartung.info(perId.get(artikelId, req.benutzer.id)));
  });
  router.delete('/wartung/:wid', (req, res) => {
    if (!wartung.loesche(req.benutzer.id, req.params.wid)) return res.status(404).json({ fehler: 'Eintrag nicht gefunden.' });
    res.status(204).end();
  });

  // Wieder in die Sammlung zurückholen (versehentlich markiert, zurückgekauft)
  router.post('/:id/zurueck', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    if (vorhanden.bestand === 'digital') throw new ValidierungsFehler({ bestand: 'Digitale Spiele gehören nicht zur Sammlung physischer Exemplare.' });
    // Leere Hülle („Nur OVP“) kommt als leere Hülle zurück, alles andere in die Sammlung
    db.prepare(`UPDATE artikel SET bestand = CASE WHEN vollstaendigkeit = 'nur_ovp' THEN 'verpackung' ELSE 'besitz' END, abgang_am = NULL, verkaufspreis = NULL,
      aktualisiert_am = datetime('now') WHERE id = ?`).run(vorhanden.id);
    erweiterungen.melde('benutzer.geaendert', req.benutzer.id);
    res.json(artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)));
  });

  router.delete('/:id', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden || konflikt(req, res, vorhanden)) return;
    loeschen.run(vorhanden.id);
    if (vorhanden.konvolut_id) konvolute.aufteilen(vorhanden.konvolut_id);
    // Das Beispiel aus der Tour nimmt seinen eigenen, privaten Katalogeintrag mit (bewusst angelegte eigene Einträge bleiben)
    if (vorhanden.katalog_id && / \(Beispiel\)$/.test(vorhanden.titel)) katalog.loescheUngenutztenEigenen(vorhanden.katalog_id, req.benutzer.id);
    bildEntfernen(vorhanden.bild_datei);
    res.status(204).end();
  });

  router.post('/:id/bild', einzeldatei('bild'), async (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) {
      if (req.file) bildEntfernen(req.file.filename);
      return;
    }
    if (!req.file) {
      return res.status(400).json({ fehler: 'Bitte ein Bild im Format JPG, PNG, WebP oder GIF hochladen.' });
    }
    // Ohne Metadaten speichern (Handyfotos enthalten sonst oft die GPS-Position, z. B. der Wohnung) – verkleinert als WebP
    let groesse;
    let datei;
    try {
      ({ datei, groesse } = await speichereEinheitlich(path.dirname(req.file.path), req.file.filename, req.file.mimetype,
        { foto: true, maxPx: konfiguration.fotoMaxPx, maxPixel: 100_000_000 }));
    } catch {
      const basis = req.file.filename.replace(/\.[^.]+$/, '');
      bildEntfernen(req.file.filename);
      bildEntfernen(`${basis}.webp`);
      return res.status(400).json({ fehler: 'Das Bild konnte nicht gelesen werden. Bitte JPG, PNG, WebP oder GIF verwenden.' });
    }
    try {
      // Das bisherige Foto wird ersetzt und zählt daher nicht mit
      speicher.pruefe(req.benutzer.id, groesse, { abzueglich: vorhanden.bild_datei ? vorhanden.bild_groesse ?? 0 : 0 });
    } catch (fehler) {
      bildEntfernen(datei);
      throw fehler;
    }
    db.prepare("UPDATE artikel SET bild_datei = ?, bild_groesse = ?, sync_bild_hash = NULL, aktualisiert_am = datetime('now') WHERE id = ?")
      .run(datei, groesse, vorhanden.id);
    bildEntfernen(vorhanden.bild_datei);
    res.json(artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)));
  });

  // Eigenes Foto des Exemplars als Titelbild: Kopie (das Foto bleibt unabhängig löschbar, das Titelbild folgt den Regeln des eigenen Fotos)
  router.post('/:id/bild-aus-foto', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    const quelle = db.prepare(`SELECT ${fotoDateiSql('m', 'anzeige_datei', 'datei')} FROM medien m
      WHERE m.id = ? AND m.artikel_id = ? AND m.benutzer_id = ? AND m.mime LIKE 'image/%'`).pluck().get(Number(req.body?.medien_id), vorhanden.id, req.benutzer.id);
    if (!quelle) return res.status(404).json({ fehler: 'Foto nicht gefunden.' });
    const datei = `${crypto.randomUUID()}${path.extname(quelle)}`;
    fs.copyFileSync(dateien.pfadVon(quelle), dateien.pfadVon(datei));
    const groesse = fs.statSync(dateien.pfadVon(datei)).size;
    try {
      speicher.pruefe(req.benutzer.id, groesse, { abzueglich: vorhanden.bild_datei ? vorhanden.bild_groesse ?? 0 : 0 });
    } catch (fehler) {
      bildEntfernen(datei);
      throw fehler;
    }
    db.prepare("UPDATE artikel SET bild_datei = ?, bild_groesse = ?, sync_bild_hash = NULL, aktualisiert_am = datetime('now') WHERE id = ?")
      .run(datei, groesse, vorhanden.id);
    bildEntfernen(vorhanden.bild_datei);
    res.json(artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)));
  });

  router.delete('/:id/bild', (req, res) => {
    const vorhanden = holeOder404(req, res);
    if (!vorhanden) return;
    // „geloescht“ merkt sich der Sync: das Foto wird auch auf der Gegenseite entfernt
    db.prepare("UPDATE artikel SET bild_datei = NULL, bild_groesse = NULL, sync_bild_hash = 'geloescht', aktualisiert_am = datetime('now') WHERE id = ?").run(vorhanden.id);
    bildEntfernen(vorhanden.bild_datei);
    res.json(artikelZuObjekt(perId.get(vorhanden.id, req.benutzer.id)));
  });

  return router;
}
