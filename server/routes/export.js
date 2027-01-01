import crypto from 'node:crypto';
import { Router } from 'express';
import {
  ARTIKELTYPEN, MERCH_KATEGORIEN, ZUSTAENDE, VOLLSTAENDIGKEITEN, REGIONEN, HERKUNFT, BESTAND, SPIELSTATUS, WARTUNGSARTEN, beschriftung,
} from '../../shared/konstanten.js';
import { pruefeArtikel, pruefeKatalogEintrag, ValidierungsFehler } from '../services/validierung.js';

const CSV_SPALTEN = [
  ['id', 'ID'],
  ['typ', 'Artikeltyp', (w) => beschriftung(ARTIKELTYPEN, w)],
  ['titel', 'Titel'],
  ['plattform', 'Plattform'],
  ['merch_kategorie', 'Merch-Kategorie', (w) => beschriftung(MERCH_KATEGORIEN, w)],
  ['spiel_titel', 'Gehört zu (Spiel)'],
  ['region', 'Region', (w) => beschriftung(REGIONEN, w)],
  ['zustand', 'Zustand', (w) => beschriftung(ZUSTAENDE, w)],
  ['vollstaendigkeit', 'Vollständigkeit', (w) => beschriftung(VOLLSTAENDIGKEITEN, w)],
  ['farbe', 'Farbe'],
  ['edition', 'Edition/Variante'],
  ['modellnummer', 'Modellnummer'],
  ['drucknummer', 'Drucknummer (Cover)'],
  ['seriennummer', 'Seriennummer'],
  ['seriennummer_ovp', 'Seriennummer OVP'],
  ['lagerort', 'Lagerort'],
  ['barcode', 'Barcode'],
  ['barcode2', 'Zweiter Barcode'],
  ['anzahl', 'Anzahl'],
  ['kaufpreis', 'Kaufpreis (EUR)', (w) => (w == null ? '' : w.toFixed(2).replace('.', ','))],
  ['kaufdatum', 'Kaufdatum', (w) => (w ? w.split('-').reverse().join('.') : '')],
  ['herkunft', 'Herkunft', (w) => beschriftung(HERKUNFT, w)],
  ['konvolut_name', 'Konvolut'],
  ['marktwert', 'Marktwert (EUR)', (w) => (w == null ? '' : w.toFixed(2).replace('.', ','))],
  ['bestand', 'Bestand', (w) => beschriftung(BESTAND, w)],
  ['spielstatus', 'Spielstatus', (w) => beschriftung(SPIELSTATUS, w)],
  ['durchgespielt_am', 'Durchgespielt am', (w) => (w ? w.split('-').reverse().join('.') : '')],
  ['abgang_am', 'Verkauft/abgegeben am', (w) => (w ? w.split('-').reverse().join('.') : '')],
  ['verkaufspreis', 'Verkaufspreis (EUR)', (w) => (w == null ? '' : w.toFixed(2).replace('.', ','))],
  ['notizen', 'Eigene Notizen'],
  ['erstellt_am', 'Erfasst am'],
];

function csvFeld(wert) {
  let text = wert == null ? '' : String(wert);
  // Formel-Injektion in Excel/LibreOffice verhindern: Zellen, die mit = + - @ beginnen, als Text markieren
  if (typeof wert === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function exportRouter({ db, plattformen, erweiterungen }) {
  const router = Router();
  const datumHeute = () => new Date().toISOString().slice(0, 10);

  router.get('/export.json', (req, res) => {
    const artikel = db.prepare('SELECT * FROM artikel WHERE benutzer_id = ? ORDER BY id').all(req.benutzer.id)
      .map(({ benutzer_id: _b, bild_datei: _d, bild_groesse: _g, ...rest }) => rest);
    const eigeneKatalogeintraege = db.prepare(`SELECT * FROM katalog WHERE quelle = 'eigen'
      AND id IN (SELECT katalog_id FROM artikel WHERE benutzer_id = @b UNION SELECT id FROM katalog WHERE erstellt_von = @b)
      ORDER BY id`).all({ b: req.benutzer.id }).map(({ erstellt_von: _e, ...rest }) => rest);
    res.attachment(`zockerdb-${datumHeute()}.json`);
    const konvolute = db.prepare('SELECT * FROM konvolute WHERE benutzer_id = ? ORDER BY id').all(req.benutzer.id).map(({ benutzer_id: _b, ...rest }) => rest);
    // Wartungsverlauf gehört zum Exemplar (über die alte Artikel-ID zugeordnet)
    const wartungen = db.prepare('SELECT artikel_id, art, datum, notiz FROM wartungen WHERE benutzer_id = ? ORDER BY id').all(req.benutzer.id);
    // Andockpunkt „export.json“ (benutzerId): Zusatzmodule ergänzen eigene Daten zum Exemplar (über die Artikel-ID zugeordnet)
    res.json({
      format: 'zockerdb', version: 1, exportiert_am: new Date().toISOString(), artikel, eigeneKatalogeintraege, konvolute, wartungen,
      ...erweiterungen.sammle('export.json', req.benutzer.id),
    });
  });

  /**
   * Datenauskunft (Art. 15 und 20 DSGVO): alle personenbezogenen Daten des Kontos in maschinenlesbarer Form.
   * Geheimnisse (Passwort-Hash, 2FA-Geheimnis, Zugangsdaten, Sitzungs-Tokens) werden nicht ausgegeben.
   */
  router.get('/export/datenauskunft.json', (req, res) => {
    const b = req.benutzer.id;
    const alle = (sql) => db.prepare(sql).all(b);
    const konto = db.prepare(`SELECT id, benutzername, anzeigename, email, rolle, gesperrt, totp_aktiv, sammlung_oeffentlich, benachrichtigung_email, steam_id,
        freigabe_token IS NOT NULL AS freigabe_link_aktiv, freigabe_wert, speicher_limit_mb, bedingungen_akzeptiert_am, erstellt_am, letzte_anmeldung,
        funktionen, meine_systeme, touren, freistellen_helfer, freistellen_hilft, avatar_symbol, avatar_farbe, avatar_datei
      FROM benutzer WHERE id = ?`).get(b);
    const json = (w) => { try { return w ? JSON.parse(w) : null; } catch { return null; } };
    res.attachment(`zockerdb-datenauskunft-${datumHeute()}.json`);
    res.json({
      hinweis: 'Datenauskunft nach Art. 15 DSGVO. Nicht enthalten sind Geheimnisse wie Passwort-Hash, 2FA-Schlüssel, Sitzungs-Tokens und Zugangsdaten.',
      erstellt_am: new Date().toISOString(),
      konto: { ...konto, totp_aktiv: Boolean(konto.totp_aktiv), funktionen: json(konto.funktionen), meine_systeme: json(konto.meine_systeme), touren: json(konto.touren) },
      angemeldete_geraete: alle('SELECT geraet, erstellt_am, laeuft_ab FROM sitzungen WHERE benutzer_id = ? AND stufe = \'voll\' ORDER BY erstellt_am'),
      sammlung: alle('SELECT * FROM artikel WHERE benutzer_id = ? ORDER BY id').map(({ benutzer_id: _b, ...rest }) => rest),
      konvolute: alle('SELECT * FROM konvolute WHERE benutzer_id = ? ORDER BY id').map(({ benutzer_id: _b, ...rest }) => rest),
      eigene_katalogeintraege: alle("SELECT id, typ, titel, plattformen, erscheinungsjahr, hersteller, status, serie_id, serien_nummer, erstellt_am FROM katalog WHERE erstellt_von = ? ORDER BY id"),
      gefolgte_serien: alle('SELECT s.id, s.name, f.erstellt_am FROM serien_folgen f JOIN serien s ON s.id = f.serie_id WHERE f.benutzer_id = ? ORDER BY s.name'),
      eigene_serien: alle('SELECT id, name, ueber_id, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, status, erstellt_am FROM serien WHERE erstellt_von = ? ORDER BY id'),
      // Inkl. Einwilligung zur öffentlichen Anzeige von Fotos (mit Zeitpunkt) und Namensnennung
      scans_und_dokumente: alle(`SELECT id, katalog_id, art, titel, sichtbarkeit, originalname, mime, groesse, erstellt_am, frei_status,
        oeffentlich_erlaubt, oeffentlich_erlaubt_am, name_nennen, oeffentlich FROM medien WHERE benutzer_id = ? ORDER BY id`),
      kommentare: alle('SELECT katalog_id, text, erstellt_am, aktualisiert_am FROM kommentare WHERE benutzer_id = ? ORDER BY id'),
      wartungen: alle('SELECT artikel_id, art, datum, notiz, erstellt_am FROM wartungen WHERE benutzer_id = ? ORDER BY id'),
      verleihungen: alle('SELECT v.artikel_id, v.an_name, v.seit, v.rueckgabe_geplant, v.zurueck_am, v.notiz, v.bestaetigung FROM verleihungen v WHERE v.verleiher_id = ? ORDER BY v.id'),
      erfahrungsberichte: alle('SELECT katalog_id, text, wertung, status, erstellt_am, aktualisiert_am FROM erfahrungsberichte WHERE benutzer_id = ? ORDER BY id'),
      benachrichtigungen: alle('SELECT art, titel, text, gelesen, erstellt_am FROM benachrichtigungen WHERE benutzer_id = ? ORDER BY id'),
      // Daten aus Zusatzmodulen
      ...erweiterungen.sammle('datenauskunft', b),
    });
  });

  // CSV im deutschen Excel-Format: Semikolon als Trenner, Dezimalkomma, UTF-8 mit BOM.
  router.get('/export.csv', (req, res) => {
    const artikel = db.prepare(`SELECT a.*, k.name AS konvolut_name, sk.titel AS spiel_titel,
        NULLIF(concat_ws(' › ', a.lagerort_ort, a.lagerort_regal, a.lagerort_fach), '') AS lagerort FROM artikel a LEFT JOIN konvolute k ON k.id = a.konvolut_id
        LEFT JOIN katalog sk ON sk.id = a.spiel_katalog_id
      WHERE a.benutzer_id = ? ORDER BY a.titel COLLATE NOCASE`).all(req.benutzer.id);
    const zeilen = [
      CSV_SPALTEN.map(([, kopf]) => csvFeld(kopf)).join(';'),
      ...artikel.map((a) => CSV_SPALTEN.map(([feld, , format]) => csvFeld(format ? format(a[feld]) : a[feld])).join(';')),
    ];
    res.attachment(`zockerdb-${datumHeute()}.csv`);
    res.type('text/csv; charset=utf-8').send(`﻿${zeilen.join('\r\n')}\r\n`);
  });

  // Import einer zuvor exportierten JSON-Datei. Artikel werden ergänzt, nicht ersetzt.
  router.post('/import', (req, res) => {
    const daten = req.body;
    const liste = Array.isArray(daten) ? daten : daten?.artikel;
    if (!Array.isArray(liste)) return res.status(400).json({ fehler: 'Unbekanntes Dateiformat. Bitte eine Export-Datei dieser App verwenden.' });
    // Obergrenzen: Der Import läuft in einer Transaktion und blockiert so lange den Server
    const MAX_IMPORT = { artikel: 20_000, konvolute: 5_000, eigeneKatalogeintraege: 20_000 };
    if (liste.length > MAX_IMPORT.artikel) return res.status(400).json({ fehler: `Höchstens ${MAX_IMPORT.artikel.toLocaleString('de-DE')} Exemplare je Import. Bitte die Datei aufteilen.` });
    if ((Array.isArray(daten?.konvolute) ? daten.konvolute.length : 0) > MAX_IMPORT.konvolute || (Array.isArray(daten?.eigeneKatalogeintraege) ? daten.eigeneKatalogeintraege.length : 0) > MAX_IMPORT.eigeneKatalogeintraege) {
      return res.status(400).json({ fehler: 'Die Datei enthält zu viele Konvolute oder Katalogeinträge. Bitte die Datei aufteilen.' });
    }

    const katalogIds = new Map();
    const katalogEinfuegen = db.prepare(`
      INSERT INTO katalog (quelle, externe_id, typ, titel, plattformen, erscheinungsjahr, hersteller, cover_url, beschreibung, erstellt_von, status)
      VALUES ('eigen', @externe_id, @typ, @titel, @plattformen, @erscheinungsjahr, @hersteller, @cover_url, @beschreibung, @erstellt_von, 'privat')
      RETURNING id`);
    const eigenerMitExternerId = db.prepare("SELECT id, erstellt_von FROM katalog WHERE quelle = 'eigen' AND externe_id = ?");
    // Nur freigegebene oder eigene Katalogeinträge dürfen verknüpft werden
    const katalogVorhanden = db.prepare("SELECT id FROM katalog WHERE id = ? AND (status = 'freigegeben' OR erstellt_von = ?)");
    const felder = ['benutzer_id', 'typ', 'titel', 'plattform', 'katalog_id', 'barcode', 'cover_url', 'zustand', 'vollstaendigkeit', 'region',
      'farbe', 'edition', 'modellnummer', 'seriennummer', 'notizen', 'kaufpreis', 'kaufdatum', 'anzahl', 'marktwert', 'plattform_id',
      'herkunft', 'konvolut_id', 'kaufpreis_anteilig', 'bestand', 'abgang_am', 'verkaufspreis', 'digital_quelle', 'spielstatus', 'durchgespielt_am', 'spielzeit_minuten',
      'lagerort_ort', 'lagerort_regal', 'lagerort_fach', 'beilagen', 'seriennummer_ovp', 'privat', 'importiert_aus', 'zustand_ovp',
      'neupreis', 'erstkauf_datum', 'erstkauf_quelle', 'kauf_quelle', 'beilagen_notiz', 'drucknummer', 'zustand_inlay', 'inlay_maengel', 'merch_kategorie', 'spiel_katalog_id', 'barcode2'];
    const einfuegen = db.prepare(`INSERT INTO artikel (${felder.join(', ')}) VALUES (${felder.map((f) => `@${f}`).join(', ')}) RETURNING id`);
    const wartungEinfuegen = db.prepare('INSERT INTO wartungen (artikel_id, benutzer_id, art, datum, notiz) VALUES (?, ?, ?, ?, ?)');
    const wartungenJe = new Map();
    for (const w of Array.isArray(daten?.wartungen) ? daten.wartungen.slice(0, 50_000) : []) {
      if (!WARTUNGSARTEN.some((a) => a.value === w?.art) || !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(w?.datum ?? '')) continue;
      if (!wartungenJe.has(w.artikel_id)) wartungenJe.set(w.artikel_id, []);
      wartungenJe.get(w.artikel_id).push(w);
    }

    const fehlerhaft = [];
    let importiert = 0;
    const artikelIds = new Map(); // alte Artikel-ID aus der Datei → neue ID
    // Konvolute neu anlegen (alte ID → neue ID)
    const konvolutIds = new Map();
    db.transaction(() => {
      for (const k of Array.isArray(daten?.konvolute) ? daten.konvolute : []) {
        if (!k?.name) continue;
        const { id } = db.prepare(`INSERT INTO konvolute (benutzer_id, name, preis, kaufdatum, quelle, notizen, aufteilung, teile, abgeschlossen_am)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).get(req.benutzer.id, String(k.name).slice(0, 200), Number.isFinite(k.preis) ? k.preis : null,
          /^\d{4}(-\d{2}(-\d{2})?)?$/.test(k.kaufdatum ?? '') ? k.kaufdatum : null, k.quelle ? String(k.quelle).slice(0, 200) : null,
          k.notizen ? String(k.notizen).slice(0, 5000) : null, k.aufteilung === 'wert' ? 'wert' : 'gleich',
          Number.isInteger(k.teile) && k.teile > 0 ? k.teile : null, /^\d{4}-\d{2}-\d{2}/.test(k.abgeschlossen_am ?? '') ? String(k.abgeschlossen_am).slice(0, 19) : null);
        konvolutIds.set(k.id, id);
      }
      for (const eintrag of daten?.eigeneKatalogeintraege ?? []) {
        if (!eintrag?.titel || !eintrag?.externe_id) continue;
        const vorhanden = eigenerMitExternerId.get(String(eintrag.externe_id));
        if (vorhanden?.erstellt_von === req.benutzer.id) {
          katalogIds.set(eintrag.id, vorhanden.id);
          continue;
        }
        // Wie beim Anlegen prüfen (Typ, Längen, nur http(s)-Bildadressen); Ungültiges wird übersprungen
        let geprueft;
        try {
          let plattformenRoh = eintrag.plattformen;
          if (typeof plattformenRoh === 'string') { try { plattformenRoh = JSON.parse(plattformenRoh); } catch { plattformenRoh = []; } }
          geprueft = pruefeKatalogEintrag({ ...eintrag, typ: eintrag.typ ?? 'spiel', plattformen: Array.isArray(plattformenRoh) ? plattformenRoh : [] });
        } catch (fehler) {
          if (fehler instanceof ValidierungsFehler) continue;
          throw fehler;
        }
        const { id } = katalogEinfuegen.get({
          externe_id: vorhanden ? crypto.randomUUID() : String(eintrag.externe_id).slice(0, 100), typ: geprueft.typ, titel: geprueft.titel,
          plattformen: JSON.stringify(geprueft.plattformen), erscheinungsjahr: geprueft.erscheinungsjahr, hersteller: geprueft.hersteller,
          cover_url: geprueft.cover_url, beschreibung: geprueft.beschreibung, erstellt_von: req.benutzer.id,
        });
        katalogIds.set(eintrag.id, id);
      }
      liste.forEach((roh, index) => {
        try {
          const artikel = pruefeArtikel({ ...roh, katalog_id: null, konvolut_id: null });
          artikel.konvolut_id = konvolutIds.get(roh?.konvolut_id) ?? null;
          artikel.kaufpreis_anteilig = artikel.konvolut_id && roh?.kaufpreis_anteilig ? 1 : 0;
          const alteKatalogId = roh?.katalog_id;
          artikel.katalog_id = katalogIds.get(alteKatalogId) ?? (katalogVorhanden.get(alteKatalogId ?? -1, req.benutzer.id)?.id ?? null);
          const alteSpielId = roh?.spiel_katalog_id;
          artikel.spiel_katalog_id = alteSpielId == null ? null : (katalogIds.get(alteSpielId) ?? (katalogVorhanden.get(alteSpielId, req.benutzer.id)?.id ?? null));
          if (artikel.cover_url?.startsWith('/')) artikel.cover_url = null; // Fotos werden nicht mit exportiert
          const plattform = plattformen.zuordnen(artikel.plattform);
          const { id } = einfuegen.get({ ...artikel, benutzer_id: req.benutzer.id, plattform_id: plattform?.id ?? null, plattform: plattform?.name ?? artikel.plattform, importiert_aus: 'sicherung' });
          if (roh?.id != null) artikelIds.set(roh.id, id);
          for (const w of (roh?.id != null && wartungenJe.get(roh.id)) || []) {
            wartungEinfuegen.run(id, req.benutzer.id, w.art, w.datum, w.notiz ? String(w.notiz).slice(0, 1000) : null);
          }
          importiert++;
        } catch (fehler) {
          if (!(fehler instanceof ValidierungsFehler)) throw fehler;
          fehlerhaft.push({ zeile: index + 1, titel: roh?.titel ?? null, fehler: fehler.fehler });
        }
      });
      // Andockpunkt „import.json“ ({ daten, benutzerId, artikelIds }): Zusatzmodule übernehmen ihre Daten aus der Datei
      for (const fn of erweiterungen.alle('import.json')) fn({ daten, benutzerId: req.benutzer.id, artikelIds });
    })();
    res.json({ importiert, fehlerhaft });
  });

  return router;
}
