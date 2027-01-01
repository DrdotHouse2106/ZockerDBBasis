import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { PLATTFORM_STAMMDATEN } from '../shared/konstanten.js';
import { datenpaketeEinspielen } from './stammdaten/datenpakete.js';
import { DATENPAKETE } from './stammdaten/pakete/index.js';
import { ordnePlattformZu, ladePlattformIndex } from './services/plattformen.js';
import { RECHTLICHE_VORLAGEN } from './rechtliche-vorlagen.js';
import { MODULE } from './module.js';
import { normSql } from './services/suchwoerter.js';
import { bekannteSpieleVerknuepfen } from './services/serienspiele.js';
import { loescheWennUngenutzt } from './services/katalog.js';

// Migrationen werden der Reihe nach ausgeführt. Neue Änderungen am Schema
// immer als neuen Eintrag unten anhängen – bestehende nie verändern.
const MIGRATIONEN = [
  `
  CREATE TABLE katalog (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    quelle           TEXT    NOT NULL,              -- 'igdb' oder 'eigen'
    externe_id       TEXT,                          -- z. B. IGDB-ID
    typ              TEXT    NOT NULL DEFAULT 'spiel',
    titel            TEXT    NOT NULL,
    plattformen      TEXT    NOT NULL DEFAULT '[]', -- JSON-Array
    erscheinungsjahr INTEGER,
    hersteller       TEXT,
    cover_url        TEXT,
    beschreibung     TEXT,
    daten            TEXT,                          -- Rohdaten (JSON)
    erstellt_am      TEXT    NOT NULL DEFAULT (datetime('now')),
    aktualisiert_am  TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE (quelle, externe_id)
  );
  CREATE INDEX idx_katalog_titel ON katalog (titel COLLATE NOCASE);

  CREATE TABLE barcodes (
    code         TEXT PRIMARY KEY,
    katalog_id   INTEGER REFERENCES katalog (id) ON DELETE SET NULL,
    produktname  TEXT,
    quelle       TEXT,
    abgerufen_am TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE api_cache (
    schluessel   TEXT PRIMARY KEY,
    daten        TEXT    NOT NULL,
    abgerufen_am INTEGER NOT NULL                   -- Unix-Zeit in ms
  );

  CREATE TABLE einstellungen (
    schluessel TEXT PRIMARY KEY,
    wert       TEXT
  );

  CREATE TABLE artikel (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    typ              TEXT    NOT NULL,
    titel            TEXT    NOT NULL,
    plattform        TEXT,
    katalog_id       INTEGER REFERENCES katalog (id) ON DELETE SET NULL,
    barcode          TEXT,
    cover_url        TEXT,
    bild_datei       TEXT,
    zustand          TEXT,
    vollstaendigkeit TEXT,
    region           TEXT,
    farbe            TEXT,
    edition          TEXT,
    modellnummer     TEXT,
    seriennummer     TEXT,
    notizen          TEXT,
    kaufpreis        REAL,
    kaufdatum        TEXT,
    anzahl           INTEGER NOT NULL DEFAULT 1,
    erstellt_am      TEXT    NOT NULL DEFAULT (datetime('now')),
    aktualisiert_am  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_artikel_typ ON artikel (typ);
  CREATE INDEX idx_artikel_titel ON artikel (titel COLLATE NOCASE);
  CREATE INDEX idx_artikel_barcode ON artikel (barcode);
  `,
  // 2: Benutzerkonten, Sitzungen, 2FA, Scans/Dokumente
  `
  CREATE TABLE benutzer (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzername         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    anzeigename          TEXT,
    passwort_hash        TEXT    NOT NULL,
    rolle                TEXT    NOT NULL DEFAULT 'nutzer',   -- 'admin' oder 'nutzer'
    gesperrt             INTEGER NOT NULL DEFAULT 0,
    totp_geheimnis       TEXT,                                -- verschlüsselt
    totp_aktiv           INTEGER NOT NULL DEFAULT 0,
    totp_letzter_schritt INTEGER,
    wiederherstellungscodes TEXT,                             -- JSON-Array mit Hashes
    sammlung_oeffentlich INTEGER NOT NULL DEFAULT 0,
    erstellt_am          TEXT    NOT NULL DEFAULT (datetime('now')),
    letzte_anmeldung     TEXT
  );

  CREATE TABLE sitzungen (
    token_hash   TEXT PRIMARY KEY,
    benutzer_id  INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    stufe        TEXT    NOT NULL DEFAULT 'voll',            -- 'voll' oder '2fa' (wartet auf Code)
    laeuft_ab    INTEGER NOT NULL,                           -- Unix-Zeit in ms
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now')),
    geraet       TEXT
  );
  CREATE INDEX idx_sitzungen_benutzer ON sitzungen (benutzer_id);

  ALTER TABLE artikel ADD COLUMN benutzer_id INTEGER REFERENCES benutzer (id) ON DELETE CASCADE;
  ALTER TABLE artikel ADD COLUMN marktwert REAL;
  CREATE INDEX idx_artikel_benutzer ON artikel (benutzer_id);

  ALTER TABLE katalog ADD COLUMN erstellt_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL;

  CREATE TABLE medien (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    katalog_id      INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    benutzer_id     INTEGER REFERENCES benutzer (id) ON DELETE CASCADE,
    art             TEXT    NOT NULL,     -- cover_vorne, cover_hinten, cover_komplett, handbuch, label, sonstiges
    titel           TEXT,
    sichtbarkeit    TEXT    NOT NULL DEFAULT 'privat',       -- 'privat' oder 'geteilt'
    datei           TEXT    NOT NULL,     -- Original
    anzeige_datei   TEXT,                 -- browsertaugliche Version (z. B. aus TIFF)
    vorschau_datei  TEXT,                 -- kleines Vorschaubild
    originalname    TEXT,
    mime            TEXT    NOT NULL,
    groesse         INTEGER NOT NULL,
    breite          INTEGER,
    hoehe           INTEGER,
    dpi             REAL,
    seiten          INTEGER,
    erstellt_am     TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_medien_katalog ON medien (katalog_id);

  `,
  // 3: Prüfstatus, Plattform-Stammdaten, Varianten, Kommentare
  `
  CREATE TABLE plattformen (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    name             TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    kurz             TEXT    NOT NULL,
    hersteller       TEXT    NOT NULL DEFAULT 'Sonstige',
    typ              TEXT    NOT NULL DEFAULT 'konsole',   -- konsole, handheld, computer, sonstige
    erscheinungsjahr INTEGER,
    aliase           TEXT    NOT NULL DEFAULT '[]'         -- JSON-Array alternativer Namen
  );

  CREATE TABLE katalog_plattformen (
    katalog_id   INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    plattform_id INTEGER NOT NULL REFERENCES plattformen (id) ON DELETE CASCADE,
    PRIMARY KEY (katalog_id, plattform_id)
  );
  CREATE INDEX idx_katalog_plattformen_plattform ON katalog_plattformen (plattform_id);

  ALTER TABLE artikel ADD COLUMN plattform_id INTEGER REFERENCES plattformen (id) ON DELETE SET NULL;
  CREATE INDEX idx_artikel_plattform ON artikel (plattform_id);

  -- Moderation des globalen Katalogs
  ALTER TABLE katalog ADD COLUMN status TEXT NOT NULL DEFAULT 'freigegeben';
  ALTER TABLE katalog ADD COLUMN eingereicht_am TEXT;
  ALTER TABLE katalog ADD COLUMN geprueft_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL;
  ALTER TABLE katalog ADD COLUMN geprueft_am TEXT;
  ALTER TABLE katalog ADD COLUMN pruefung_notiz TEXT;
  UPDATE katalog SET status = CASE
    WHEN quelle = 'igdb' THEN 'freigegeben'
    WHEN erstellt_von IN (SELECT id FROM benutzer WHERE rolle = 'admin') THEN 'freigegeben'
    ELSE 'eingereicht' END,
    eingereicht_am = CASE WHEN quelle = 'eigen' THEN erstellt_am END;
  CREATE INDEX idx_katalog_status ON katalog (status);

  -- Bekannte Varianten/Revisionen eines Katalogeintrags (z. B. SCPH-1002, SCPH-5502 …)
  CREATE TABLE katalog_varianten (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    katalog_id       INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    bezeichnung      TEXT    NOT NULL,
    modellnummer     TEXT,
    farbe            TEXT,
    edition          TEXT,
    region           TEXT,
    erscheinungsjahr INTEGER,
    beschreibung     TEXT,
    status           TEXT    NOT NULL DEFAULT 'privat',
    erstellt_von     INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    geprueft_von     INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    pruefung_notiz   TEXT,
    erstellt_am      TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_varianten_katalog ON katalog_varianten (katalog_id);
  ALTER TABLE artikel ADD COLUMN variante_id INTEGER REFERENCES katalog_varianten (id) ON DELETE SET NULL;

  -- Scans: „geteilt“ wird zu „eingereicht“ (muss jetzt freigegeben werden)
  UPDATE medien SET sichtbarkeit = 'eingereicht' WHERE sichtbarkeit = 'geteilt';
  ALTER TABLE medien ADD COLUMN geprueft_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL;
  ALTER TABLE medien ADD COLUMN geprueft_am TEXT;
  ALTER TABLE medien ADD COLUMN pruefung_notiz TEXT;

  -- Barcode-Zuordnungen je Benutzer (private Einträge verraten so nichts an andere)
  CREATE TABLE barcode_zuordnungen (
    code        TEXT    NOT NULL,
    katalog_id  INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    benutzer_id INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (code, katalog_id, benutzer_id)
  );
  INSERT OR IGNORE INTO barcode_zuordnungen (code, katalog_id, benutzer_id)
    SELECT DISTINCT a.barcode, a.katalog_id, a.benutzer_id FROM artikel a
    WHERE a.barcode IS NOT NULL AND a.katalog_id IS NOT NULL AND a.benutzer_id IS NOT NULL;

  -- Private Kommentare/Notizen zu einem Spiel oder Gerät
  CREATE TABLE kommentare (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id     INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    katalog_id      INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    text            TEXT    NOT NULL,
    erstellt_am     TEXT    NOT NULL DEFAULT (datetime('now')),
    aktualisiert_am TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_kommentare ON kommentare (benutzer_id, katalog_id);

  -- Preis-Historie: automatische Marktpreise und gemeldete Angebote/Verkäufe

  -- Kauflinks zu konkreten Angeboten, gepflegt vom Moderationsteam
  `,
  // 4: Plattform-Stammdaten übernehmen und bestehende Freitext-Plattformen zuordnen
  (db) => {
    const einfuegen = db.prepare(`INSERT OR IGNORE INTO plattformen (name, kurz, hersteller, typ, erscheinungsjahr, aliase)
                                  VALUES (?, ?, ?, ?, ?, ?)`);
    for (const p of PLATTFORM_STAMMDATEN) einfuegen.run(p.name, p.kurz, p.hersteller, p.typ, p.jahr, JSON.stringify(p.aliase));
    const index = ladePlattformIndex(db);
    const setzeArtikel = db.prepare('UPDATE artikel SET plattform_id = ?, plattform = ? WHERE id = ?');
    for (const a of db.prepare('SELECT id, plattform FROM artikel WHERE plattform IS NOT NULL').all()) {
      const p = ordnePlattformZu(index, a.plattform);
      if (p) setzeArtikel.run(p.id, p.name, a.id);
    }
    const verknuepfe = db.prepare('INSERT OR IGNORE INTO katalog_plattformen (katalog_id, plattform_id) VALUES (?, ?)');
    for (const k of db.prepare('SELECT id, plattformen FROM katalog').all()) {
      for (const name of JSON.parse(k.plattformen || '[]')) {
        const p = ordnePlattformZu(index, name);
        if (p) verknuepfe.run(k.id, p.id);
      }
    }
  },
  // 5: Rechtliche Seiten
  `
  CREATE TABLE seiten (
    slug            TEXT PRIMARY KEY,
    titel           TEXT NOT NULL,
    inhalt          TEXT NOT NULL DEFAULT '',
    aktualisiert_am TEXT NOT NULL DEFAULT (datetime('now')),
    aktualisiert_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL
  );

  -- Meldungen rechtswidriger/fehlerhafter Inhalte (Notice-and-Takedown, Art. 16 DSA)

  -- Von Moderatoren bearbeitete Einträge werden bei IGDB-Aktualisierungen nicht überschrieben
  ALTER TABLE katalog ADD COLUMN manuell_bearbeitet INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE benutzer ADD COLUMN bedingungen_akzeptiert_am TEXT;
  `,
  (db) => {
    const einfuegen = db.prepare('INSERT OR IGNORE INTO seiten (slug, titel, inhalt) VALUES (?, ?, ?)');
    // Ein Zusatzmodul kann ausführlichere Vorlagen mitbringen (z. B. für zockerdb.de)
    const vorlagen = MODULE.find((m) => m.rechtlicheVorlagen)?.rechtlicheVorlagen ?? RECHTLICHE_VORLAGEN;
    for (const v of vorlagen) einfuegen.run(v.slug, v.titel, v.inhalt);
  },
  // 7: Automatische Vorprüfung von Einreichungen (Felder am Katalog)
  `
  ALTER TABLE katalog ADD COLUMN automatisch_geprueft INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE katalog ADD COLUMN menschliche_pruefung INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE katalog ADD COLUMN ki_hinweis TEXT;
  ALTER TABLE katalog_varianten ADD COLUMN eingereicht_am TEXT;
  ALTER TABLE katalog_varianten ADD COLUMN automatisch_geprueft INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE katalog_varianten ADD COLUMN menschliche_pruefung INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE katalog_varianten ADD COLUMN ki_hinweis TEXT;
  UPDATE katalog_varianten SET eingereicht_am = erstellt_am WHERE status = 'eingereicht';
  `,
  // 8: (frei – gehört inzwischen zum Zusatzmodul von zockerdb.de)
  'SELECT 1',
  // 9: Speicherplatz-Kontingent je Benutzer (Größen inkl. abgeleiteter Dateien)
  `
  ALTER TABLE benutzer ADD COLUMN speicher_limit_mb INTEGER;   -- NULL = Standard (STORAGE_QUOTA_MB), 0 = unbegrenzt
  ALTER TABLE medien ADD COLUMN groesse_gesamt INTEGER;        -- Original + Anzeige- und Vorschaudatei in Byte
  ALTER TABLE artikel ADD COLUMN bild_groesse INTEGER;
  `,
  // 10: Server-Einstellungen über die Weboberfläche, Sammlerhinweise und SEO-Angaben am Katalog
  `
  CREATE TABLE server_einstellungen (
    schluessel     TEXT PRIMARY KEY,              -- Name wie in der .env, z. B. REGISTRATION_OPEN
    wert           TEXT,                          -- bei Geheimnissen AES-256-GCM-verschlüsselt
    verschluesselt INTEGER NOT NULL DEFAULT 0,
    geaendert_von  INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    geaendert_am   TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE einstellungen_protokoll (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    schluessel  TEXT    NOT NULL,
    aktion      TEXT    NOT NULL,                 -- geaendert, zurueckgesetzt, entfernt
    alt         TEXT,                             -- Geheimnisse nie im Klartext
    neu         TEXT,
    benutzer_id INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  ALTER TABLE katalog ADD COLUMN sammlerhinweise TEXT;
  ALTER TABLE katalog ADD COLUMN seo_titel TEXT;
  ALTER TABLE katalog ADD COLUMN seo_beschreibung TEXT;
  CREATE INDEX IF NOT EXISTS idx_artikel_katalog ON artikel (katalog_id);
  `,
  // 11: E-Mail-Adresse, Bestätigungs- und Passwort-Links
  `
  ALTER TABLE benutzer ADD COLUMN email TEXT;          -- nur bestätigte Adressen
  CREATE UNIQUE INDEX idx_benutzer_email ON benutzer (email) WHERE email IS NOT NULL;
  CREATE TABLE konto_tokens (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    zweck       TEXT    NOT NULL,                     -- email, passwort
    token_hash  TEXT    NOT NULL UNIQUE,              -- SHA-256, der Link selbst wird nie gespeichert
    email       TEXT,                                 -- neue, noch unbestätigte Adresse
    laeuft_ab   INTEGER NOT NULL,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_konto_tokens_benutzer ON konto_tokens (benutzer_id, zweck);
  `,
  // 12: Benachrichtigungen
  `
  CREATE TABLE benachrichtigungen (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    art         TEXT    NOT NULL,       -- freigabe, ablehnung, meldung, rolle, erfolg …
    titel       TEXT    NOT NULL,
    text        TEXT,
    link        TEXT,                   -- App-Adresse, z. B. #/katalog/5
    gelesen     INTEGER NOT NULL DEFAULT 0,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_benachrichtigungen ON benachrichtigungen (benutzer_id, gelesen, id);
  ALTER TABLE benutzer ADD COLUMN benachrichtigung_email INTEGER NOT NULL DEFAULT 0;
  `,
  // 13: Sammlung per geheimem Link teilen (auch ohne Konto)
  `
  ALTER TABLE benutzer ADD COLUMN freigabe_token TEXT;
  ALTER TABLE benutzer ADD COLUMN freigabe_wert INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX idx_benutzer_freigabe ON benutzer (freigabe_token) WHERE freigabe_token IS NOT NULL;
  `,
  // 14: (frei – Erfolge gehören inzwischen zum Zusatzmodul von zockerdb.de)
  'SELECT 1',
  // 15: (frei – gehört inzwischen zum Zusatzmodul von zockerdb.de)
  'SELECT 1',
  // 16: Versionsstand der Migrationen von Zusatzmodulen (jedes Modul zählt für sich)
  `
  CREATE TABLE modul_versionen (modul TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0);
  `,
  // 17: Originaltitel (z. B. englischer IGDB-Name), wenn der Katalog den echten deutschen Titel führt
  `
  ALTER TABLE katalog ADD COLUMN titel_original TEXT;
  `,
  // 18: Verbindung zu zockerdb.de – zentraler Katalog, Einreichungen, Datenspende und Sync der Sammlung
  `
  ALTER TABLE katalog ADD COLUMN zentral_id INTEGER;        -- eigener Eintrag: ID der Einreichung bei zockerdb.de
  ALTER TABLE katalog ADD COLUMN zentral_status TEXT;       -- eingereicht, freigegeben, abgelehnt
  ALTER TABLE katalog ADD COLUMN zentral_hinweis TEXT;      -- Begründung der Moderation von zockerdb.de
  ALTER TABLE katalog ADD COLUMN zentral_abgleich TEXT;     -- zuletzt mit zockerdb.de abgeglichen (Titel, Texte)
  ALTER TABLE artikel ADD COLUMN sync_uuid TEXT;            -- gleiche Kennung auf allen verbundenen Servern
  ALTER TABLE artikel ADD COLUMN sync_bild INTEGER NOT NULL DEFAULT 0;   -- eigenes Foto zu zockerdb.de übertragen
  ALTER TABLE artikel ADD COLUMN sync_bild_hash TEXT;       -- Prüfsumme des zuletzt übertragenen/geladenen Fotos
  UPDATE artikel SET sync_uuid = lower(hex(randomblob(16)));
  CREATE UNIQUE INDEX idx_artikel_sync ON artikel (benutzer_id, sync_uuid);
  CREATE INDEX idx_artikel_aktualisiert ON artikel (benutzer_id, aktualisiert_am);
  CREATE TRIGGER artikel_sync_uuid AFTER INSERT ON artikel WHEN NEW.sync_uuid IS NULL
  BEGIN UPDATE artikel SET sync_uuid = lower(hex(randomblob(16))) WHERE id = NEW.id; END;
  -- Gelöschte Artikel merken, damit der Sync die Löschung weitergeben kann (ohne Fremdschlüssel: Konten-Löschung)
  CREATE TABLE artikel_geloescht (
    benutzer_id  INTEGER NOT NULL,
    sync_uuid    TEXT    NOT NULL,
    geloescht_am TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (benutzer_id, sync_uuid)
  );
  CREATE TRIGGER artikel_geloescht_merken AFTER DELETE ON artikel WHEN OLD.benutzer_id IS NOT NULL AND OLD.sync_uuid IS NOT NULL
  BEGIN INSERT OR REPLACE INTO artikel_geloescht (benutzer_id, sync_uuid) VALUES (OLD.benutzer_id, OLD.sync_uuid); END;
  -- Selbst gehostet: Verbindung eines Benutzers mit seinem Konto auf zockerdb.de
  CREATE TABLE sync_verbindungen (
    benutzer_id   INTEGER PRIMARY KEY REFERENCES benutzer (id) ON DELETE CASCADE,
    token         TEXT    NOT NULL,          -- verschlüsselt
    konto         TEXT,                      -- Benutzername auf zockerdb.de
    stand_entfernt TEXT,                     -- bis hierhin Änderungen von zockerdb.de übernommen
    stand_lokal   TEXT,                      -- bis hierhin eigene Änderungen übertragen
    letzter_lauf  TEXT,
    fehler        TEXT,
    erstellt_am   TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  -- Darf die eigene Sammlung (anonym, nur Anzahlen) in die Datenspende an zockerdb.de einfließen?
  ALTER TABLE benutzer ADD COLUMN datenspende INTEGER NOT NULL DEFAULT 1;
  `,
  // 19: Herkunft ohne Einzelpreis (Konvolut, Geschenk, „schon immer“) und Konvolute mit Gesamtpreis
  `
  CREATE TABLE konvolute (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id  INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    name         TEXT    NOT NULL,
    preis        REAL,                       -- Gesamtpreis (leer = unbekannt)
    kaufdatum    TEXT,                       -- auch ungefähr (JJJJ oder JJJJ-MM)
    quelle       TEXT,                       -- z. B. Flohmarkt, Kleinanzeigen
    notizen      TEXT,
    aufteilung   TEXT    NOT NULL DEFAULT 'gleich',   -- gleich, wert
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_konvolute_benutzer ON konvolute (benutzer_id);
  ALTER TABLE artikel ADD COLUMN herkunft TEXT;
  ALTER TABLE artikel ADD COLUMN konvolut_id INTEGER REFERENCES konvolute (id) ON DELETE SET NULL;
  ALTER TABLE artikel ADD COLUMN kaufpreis_anteilig INTEGER NOT NULL DEFAULT 0;  -- Kaufpreis = Anteil am Konvolut
  CREATE INDEX idx_artikel_konvolut ON artikel (konvolut_id);
  `,
  // 20: Link zur Seite des Spiels auf IGDB.com (Quellenangabe „Auf IGDB.com ansehen“)
  `
  ALTER TABLE katalog ADD COLUMN igdb_url TEXT;
  `,
  // 21: Fotos zu Vorschlägen (nur für die Moderation), Plattform-Vorschläge, Einladungslinks
  `
  CREATE TABLE vorschlag_fotos (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    katalog_id     INTEGER,                       -- ohne Fremdschlüssel: Aufräumen löscht auch die Datei
    benutzer_id    INTEGER,                       -- NULL = von einer anderen Installation übermittelt
    datei          TEXT    NOT NULL,
    groesse        INTEGER NOT NULL DEFAULT 0,
    zentral_gesendet INTEGER NOT NULL DEFAULT 0,  -- an zockerdb.de weitergegeben
    erstellt_am    TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_vorschlag_fotos_katalog ON vorschlag_fotos (katalog_id);

  CREATE TABLE plattform_vorschlaege (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id      INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    instanz_id       INTEGER,                     -- zockerdb.de: Vorschlag einer selbst gehosteten Installation
    name             TEXT    NOT NULL,
    hersteller       TEXT,
    erscheinungsjahr INTEGER,
    typ              TEXT    NOT NULL DEFAULT 'konsole',
    hinweis          TEXT,
    status           TEXT    NOT NULL DEFAULT 'offen',  -- offen, angenommen, abgelehnt
    antwort          TEXT,
    plattform_id     INTEGER REFERENCES plattformen (id) ON DELETE SET NULL,
    zentral_id       INTEGER,                     -- selbst gehostet: Kennung des Vorschlags bei zockerdb.de
    erstellt_am      TEXT    NOT NULL DEFAULT (datetime('now')),
    entschieden_am   TEXT
  );

  CREATE TABLE einladungen (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash   TEXT    NOT NULL UNIQUE,
    notiz        TEXT,
    erstellt_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    laeuft_ab    TEXT    NOT NULL,
    benutzt_am   TEXT,
    benutzer_id  INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 22: Ideen & Wünsche – Funktionen vorschlagen und abstimmen
  `
  CREATE TABLE ideen (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id  INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    instanz_id   INTEGER,                        -- zockerdb.de: Idee von einer selbst gehosteten Installation
    titel        TEXT    NOT NULL,
    beschreibung TEXT,
    bereich      TEXT    NOT NULL DEFAULT 'sonstiges',
    status       TEXT    NOT NULL DEFAULT 'neu', -- neu, geplant, in_arbeit, umgesetzt, abgelehnt
    antwort      TEXT,
    zentral_id   INTEGER,                        -- selbst gehostet: Kennung der Idee bei zockerdb.de
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now')),
    geaendert_am TEXT
  );
  CREATE INDEX idx_ideen_status ON ideen (status);
  CREATE TABLE ideen_stimmen (
    idee_id     INTEGER NOT NULL REFERENCES ideen (id) ON DELETE CASCADE,
    benutzer_id INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (idee_id, benutzer_id)
  );
  `,
  // 23: „Meine Systeme“ – Standardsysteme (für den deutschen Markt gängige Plattformen, vorausgewählt) und die
  //     persönliche Auswahl je Benutzer (JSON-Liste von Plattform-IDs; NULL = Standardsysteme)
  `
  ALTER TABLE plattformen ADD COLUMN standard INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE benutzer ADD COLUMN meine_systeme TEXT;
  `,
  // 24: Verkaufte bzw. abgegebene Exemplare behalten (nicht mehr in Sammlung und Sammlungswert, aber mit Foto,
  //     Kaufpreis und Herkunft sichtbar). Verkaufspreis je Stück wie der Kaufpreis.
  `
  ALTER TABLE artikel ADD COLUMN bestand TEXT NOT NULL DEFAULT 'besitz';   -- besitz, verkauft, abgegeben
  ALTER TABLE artikel ADD COLUMN abgang_am TEXT;                          -- Verkaufs- bzw. Abgabedatum
  ALTER TABLE artikel ADD COLUMN verkaufspreis REAL;                      -- je Stück
  CREATE INDEX IF NOT EXISTS idx_artikel_bestand ON artikel (benutzer_id, bestand);
  `,
  // 25: Regionen, in denen ein Spiel erschienen ist (JSON-Liste: eu, na, jp, au, ww = weltweit, andere; NULL = unbekannt) –
  //     für den Katalogfilter „nur PAL“. Gefüllt aus den Erscheinungsterminen (IGDB-Datenabzug auf zockerdb.de).
  `
  ALTER TABLE katalog ADD COLUMN regionen TEXT;
  `,
  // 26: Digitale Spiele (Steam-Import): eigener Bestand „digital“ mit Herkunft und Spielzeit; Steam-Profil je Benutzer
  `
  ALTER TABLE artikel ADD COLUMN digital_quelle TEXT;          -- z. B. steam
  ALTER TABLE artikel ADD COLUMN digital_id TEXT;              -- ID bei der Quelle (Steam: App-ID)
  ALTER TABLE artikel ADD COLUMN spielzeit_minuten INTEGER;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_artikel_digital ON artikel (benutzer_id, digital_quelle, digital_id) WHERE digital_id IS NOT NULL;
  ALTER TABLE benutzer ADD COLUMN steam_id TEXT;
  ALTER TABLE benutzer ADD COLUMN steam_import_am TEXT;
  `,
  // 27: Spielstatus je Exemplar („Pile of Shame“) und freiwillige Erfahrungsberichte auf der Katalogseite
  `
  ALTER TABLE artikel ADD COLUMN spielstatus TEXT;          -- nicht_gespielt, angefangen, durchgespielt, komplett, abgebrochen
  ALTER TABLE artikel ADD COLUMN durchgespielt_am TEXT;
  CREATE TABLE IF NOT EXISTS erfahrungsberichte (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id    INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    katalog_id     INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    text           TEXT    NOT NULL,
    wertung        INTEGER,                                 -- 1 bis 5, optional
    status         TEXT    NOT NULL DEFAULT 'sichtbar',     -- sichtbar, ausgeblendet (Moderation)
    erstellt_am    TEXT    NOT NULL DEFAULT (datetime('now')),
    aktualisiert_am TEXT   NOT NULL DEFAULT (datetime('now')),
    UNIQUE (benutzer_id, katalog_id)
  );
  CREATE INDEX IF NOT EXISTS idx_berichte_katalog ON erfahrungsberichte (katalog_id, status);
  `,
  // 28: Leihliste – Exemplare verliehen an einen Namen oder einen Benutzer (mit Bestätigung), Verlauf bleibt erhalten
  `
  CREATE TABLE IF NOT EXISTS verleihungen (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    artikel_id        INTEGER NOT NULL REFERENCES artikel (id) ON DELETE CASCADE,
    verleiher_id      INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    an_name           TEXT    NOT NULL,                          -- Freitext oder Anzeigename des Benutzers
    an_benutzer_id    INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    bestaetigung      TEXT,                                      -- nur bei Benutzern: offen, bestaetigt, abgelehnt
    seit              TEXT    NOT NULL,
    rueckgabe_geplant TEXT,
    zurueck_am        TEXT,
    erinnert_am       TEXT,
    notiz             TEXT,
    erstellt_am       TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_verleihungen_aktiv ON verleihungen (artikel_id) WHERE zurueck_am IS NULL;
  CREATE INDEX IF NOT EXISTS idx_verleihungen_an ON verleihungen (an_benutzer_id, zurueck_am);
  CREATE INDEX IF NOT EXISTS idx_verleihungen_verleiher ON verleihungen (verleiher_id, zurueck_am);
  `,
  // 29: Zuschaltbare Zusatzfelder je Benutzer (Lagerort, Zustand & Wartung, Beilagen) – standardmäßig aus.
  //     Lagerort in drei Stufen, Beilagen-Checkliste und Seriennummer der OVP, Wartungsverlauf je Exemplar,
  //     Wartungsmerkmale je Katalogeintrag (vom Moderationsteam gepflegt, von allen vorschlagbar).
  `
  ALTER TABLE benutzer ADD COLUMN funktionen TEXT;             -- JSON: { lagerort, wartung, beilagen }
  ALTER TABLE artikel ADD COLUMN lagerort_ort TEXT;            -- z. B. Wohnzimmer
  ALTER TABLE artikel ADD COLUMN lagerort_regal TEXT;          -- Regal/Schrank
  ALTER TABLE artikel ADD COLUMN lagerort_fach TEXT;           -- Fach/Kiste
  CREATE INDEX IF NOT EXISTS idx_artikel_lagerort ON artikel (benutzer_id, lagerort_ort, lagerort_regal, lagerort_fach);
  ALTER TABLE artikel ADD COLUMN beilagen TEXT;                -- JSON: { anleitung: true, poster: false, … }
  ALTER TABLE artikel ADD COLUMN seriennummer_ovp TEXT;
  ALTER TABLE katalog ADD COLUMN wartungsmerkmale TEXT;        -- JSON: { speicherbatterie, optisches_laufwerk, elkos, vergilbung } (NULL = Standard je Plattform)
  CREATE TABLE IF NOT EXISTS wartungen (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    artikel_id   INTEGER NOT NULL REFERENCES artikel (id) ON DELETE CASCADE,
    benutzer_id  INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    art          TEXT    NOT NULL,                             -- batterie, recap, laufwerk, retrobright, reinigung, mod, reparatur, sonstiges
    datum        TEXT    NOT NULL,
    notiz        TEXT,
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_wartungen_artikel ON wartungen (artikel_id, datum);
  CREATE TABLE IF NOT EXISTS wartungsmerkmal_vorschlaege (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    katalog_id   INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    benutzer_id  INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    merkmale     TEXT    NOT NULL,                             -- JSON wie katalog.wartungsmerkmale
    begruendung  TEXT,
    status       TEXT    NOT NULL DEFAULT 'offen',             -- offen, uebernommen, abgelehnt
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_merkmal_vorschlaege ON wartungsmerkmal_vorschlaege (status, katalog_id);
  `,
  // 30: Barcodes sind je Plattform eindeutig – zur Zuordnung auch die Plattform merken (aus vorhandenen Exemplaren nachgetragen)
  `
  ALTER TABLE barcode_zuordnungen ADD COLUMN plattform_id INTEGER REFERENCES plattformen (id) ON DELETE SET NULL;
  UPDATE barcode_zuordnungen SET plattform_id = (
    SELECT a.plattform_id FROM artikel a WHERE a.barcode = barcode_zuordnungen.code AND a.katalog_id = barcode_zuordnungen.katalog_id
      AND a.benutzer_id = barcode_zuordnungen.benutzer_id AND a.plattform_id IS NOT NULL LIMIT 1);
  `,
  // 31: IGDB-Spieltyp (main_game, bundle, dlc, remaster …) – Hauptspiele vor Bundles und Zusatzinhalten sortieren
  `
  ALTER TABLE katalog ADD COLUMN spieltyp TEXT;
  `,
  // 32: Geführte Touren – je Tour „fertig“ oder „abgelehnt“ (JSON), damit das Angebot nicht auf jedem Gerät neu erscheint
  `
  ALTER TABLE benutzer ADD COLUMN touren TEXT;
  `,
  // 33: Fotos für die öffentliche Katalogseite – Einwilligung des Fotografen (mit Zeitpunkt als Nachweis), Namensnennung
  //     und die Entscheidung der Moderation (öffentlich oder nur für angemeldete Benutzer). „oeffentlich_offen“: Einwilligung
  //     für ein schon freigegebenes Foto, über deren öffentliche Anzeige die Moderation noch entscheiden muss
  `
  ALTER TABLE medien ADD COLUMN oeffentlich_erlaubt INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE medien ADD COLUMN oeffentlich_erlaubt_am TEXT;
  ALTER TABLE medien ADD COLUMN name_nennen INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE medien ADD COLUMN oeffentlich INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE medien ADD COLUMN oeffentlich_offen INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX IF NOT EXISTS idx_medien_oeffentlich ON medien (katalog_id) WHERE oeffentlich = 1;
  `,
  // 34: Fotos einer Variante zuordnen (z. B. PAL- oder NTSC-Modul)
  `
  ALTER TABLE medien ADD COLUMN variante_id INTEGER REFERENCES katalog_varianten (id) ON DELETE SET NULL;
  `,
  // 35: Fassungen der Nutzungsbedingungen aufbewahren und bei jedem Beitrag merken, unter welcher Fassung er eingereicht
  //     bzw. freigegeben wurde (Nachweis, welche Nutzungsrechte gelten). Die Trigger erfassen alle Wege (App, Sync, Import).
  `
  CREATE TABLE seiten_versionen (
    id              INTEGER PRIMARY KEY,
    slug            TEXT NOT NULL,
    titel           TEXT NOT NULL,
    inhalt          TEXT NOT NULL,
    gueltig_ab      TEXT NOT NULL DEFAULT (datetime('now')),
    erstellt_von    INTEGER REFERENCES benutzer (id) ON DELETE SET NULL
  );
  CREATE INDEX idx_seiten_versionen ON seiten_versionen (slug, id);
  INSERT INTO seiten_versionen (slug, titel, inhalt, gueltig_ab) SELECT slug, titel, inhalt, aktualisiert_am FROM seiten;

  ALTER TABLE katalog ADD COLUMN bedingungen_version INTEGER REFERENCES seiten_versionen (id);
  ALTER TABLE katalog_varianten ADD COLUMN bedingungen_version INTEGER REFERENCES seiten_versionen (id);
  ALTER TABLE medien ADD COLUMN bedingungen_version INTEGER REFERENCES seiten_versionen (id);

  CREATE TRIGGER katalog_bedingungen_neu AFTER INSERT ON katalog WHEN NEW.status = 'eingereicht' BEGIN
    UPDATE katalog SET bedingungen_version = (SELECT MAX(id) FROM seiten_versionen WHERE slug = 'nutzungsbedingungen') WHERE id = NEW.id;
  END;
  CREATE TRIGGER katalog_bedingungen_eingereicht AFTER UPDATE OF status ON katalog
    WHEN NEW.status = 'eingereicht' AND OLD.status IS NOT 'eingereicht' BEGIN
    UPDATE katalog SET bedingungen_version = (SELECT MAX(id) FROM seiten_versionen WHERE slug = 'nutzungsbedingungen') WHERE id = NEW.id;
  END;
  CREATE TRIGGER varianten_bedingungen_neu AFTER INSERT ON katalog_varianten WHEN NEW.status = 'eingereicht' BEGIN
    UPDATE katalog_varianten SET bedingungen_version = (SELECT MAX(id) FROM seiten_versionen WHERE slug = 'nutzungsbedingungen') WHERE id = NEW.id;
  END;
  CREATE TRIGGER varianten_bedingungen_eingereicht AFTER UPDATE OF status ON katalog_varianten
    WHEN NEW.status = 'eingereicht' AND OLD.status IS NOT 'eingereicht' BEGIN
    UPDATE katalog_varianten SET bedingungen_version = (SELECT MAX(id) FROM seiten_versionen WHERE slug = 'nutzungsbedingungen') WHERE id = NEW.id;
  END;
  -- Dateien: beim Einreichen zur Freigabe und bei der Einwilligung in die öffentliche Anzeige
  CREATE TRIGGER medien_bedingungen_neu AFTER INSERT ON medien
    WHEN NEW.sichtbarkeit = 'eingereicht' OR NEW.oeffentlich_erlaubt = 1 BEGIN
    UPDATE medien SET bedingungen_version = (SELECT MAX(id) FROM seiten_versionen WHERE slug = 'nutzungsbedingungen') WHERE id = NEW.id;
  END;
  CREATE TRIGGER medien_bedingungen_freigabe AFTER UPDATE OF sichtbarkeit, oeffentlich_erlaubt ON medien
    WHEN (NEW.sichtbarkeit = 'eingereicht' AND OLD.sichtbarkeit IS NOT 'eingereicht') OR (NEW.oeffentlich_erlaubt = 1 AND OLD.oeffentlich_erlaubt = 0) BEGIN
    UPDATE medien SET bedingungen_version = (SELECT MAX(id) FROM seiten_versionen WHERE slug = 'nutzungsbedingungen') WHERE id = NEW.id;
  END;
  `,
  // 36: Zugang anfragen bei geschlossener Registrierung (Name, E-Mail, Nachricht – nach 90 Tagen gelöscht)
  `
  CREATE TABLE zugangsanfragen (
    id            INTEGER PRIMARY KEY,
    name          TEXT,
    email         TEXT    NOT NULL,
    nachricht     TEXT,
    status        TEXT    NOT NULL DEFAULT 'offen',     -- offen, eingeladen
    erstellt_am   TEXT    NOT NULL DEFAULT (datetime('now')),
    bearbeitet_am TEXT,
    bearbeitet_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL
  );
  CREATE INDEX idx_zugangsanfragen_status ON zugangsanfragen (status, erstellt_am);
  `,
  // 37: Benachrichtigungen je Art abschaltbar (App, E-Mail, Push) – JSON {kategorie: {app, email, push}}, leer = Standard
  `
  ALTER TABLE benutzer ADD COLUMN benachrichtigung_auswahl TEXT;
  `,
  // 38: Einzelne Exemplare als privat markieren – nur für den Besitzer sichtbar (nicht im geteilten Link, in der Community,
  //     in Trends oder öffentlichen Statistiken)
  `
  ALTER TABLE artikel ADD COLUMN privat INTEGER NOT NULL DEFAULT 0;
  `,
  // 39: Wie ein Exemplar angelegt wurde – NULL = von Hand, sonst Import (csv, sicherung, steam). Importe sind keine
  //     Neuzugänge und zählen nicht für Trends und „Zuletzt aufgenommen“.
  `
  ALTER TABLE artikel ADD COLUMN importiert_aus TEXT;
  `,
  // 40: „Neu seit deinem letzten Besuch“ – Kennungen der Neuerungen, die der Benutzer schon gesehen hat (JSON-Liste)
  `
  ALTER TABLE benutzer ADD COLUMN neuigkeiten_gesehen TEXT;
  `,
  // 41: Nach dem Hinzufügen nach fehlenden Fotos fragen (am Konto statt nur im Browser – wieder einschaltbar)
  `
  ALTER TABLE benutzer ADD COLUMN fotos_nachfragen INTEGER NOT NULL DEFAULT 1;
  `,
  // 42: Zustand der Hülle/OVP getrennt vom Datenträger bzw. Gerät (oft ist die Disc gut, die Hülle nicht);
  //     Felder, die ein Sammler im Formular nicht sehen möchte (JSON-Liste, z. B. ["seriennummer"])
  `
  ALTER TABLE artikel ADD COLUMN zustand_ovp TEXT;
  ALTER TABLE benutzer ADD COLUMN ausgeblendete_felder TEXT;
  `,
  // 43: Preisgeschichte am Exemplar – Erstkauf laut Beleg (z. B. Kassenbon des Vorbesitzers: Neupreis, Datum, Händler),
  //     wo man selbst gekauft hat, und welche Beilagen genau dabei sind (z. B. „Club-Nintendo-Katalog 1998“)
  `
  ALTER TABLE artikel ADD COLUMN neupreis REAL;
  ALTER TABLE artikel ADD COLUMN erstkauf_datum TEXT;
  ALTER TABLE artikel ADD COLUMN erstkauf_quelle TEXT;
  ALTER TABLE artikel ADD COLUMN kauf_quelle TEXT;
  ALTER TABLE artikel ADD COLUMN beilagen_notiz TEXT;
  `,
  // 44: Sprachen eines Spiels laut IGDB (Sprachausgabe, Untertitel, Menü je Sprache) als JSON, z. B. {"de":["audio","menue"]}
  `
  ALTER TABLE katalog ADD COLUMN sprachen TEXT;
  `,
  // 45: Fotos standardmäßig auch öffentlich zeigen (Spieleseite, Suchmaschinen) – bewusst im Konto einzuschalten, Standard aus
  `
  ALTER TABLE benutzer ADD COLUMN fotos_oeffentlich INTEGER NOT NULL DEFAULT 0;
  `,
  // 46: Drucknummer des Covers bei Spielen (z. B. „8826161“ unter der CUSA-Nummer) – gleich für alle Exemplare eines Drucks
  `
  ALTER TABLE artikel ADD COLUMN drucknummer TEXT;
  `,
  // 47: Gesammelte Benachrichtigungen (z. B. „5 deiner Fotos wurden freigegeben“ statt fünf einzelner Meldungen)
  `
  ALTER TABLE benachrichtigungen ADD COLUMN sammel TEXT;
  ALTER TABLE benachrichtigungen ADD COLUMN anzahl INTEGER NOT NULL DEFAULT 1;
  `,
  // 48: Zustand des Inlays (Cover-Einleger hinter der Folie) getrennt von der Hülle, dazu typische Mängel
  //     als kommagetrennte Schlüssel (z. B. „eingerissen,wasserschaden“)
  `
  ALTER TABLE artikel ADD COLUMN zustand_inlay TEXT;
  ALTER TABLE artikel ADD COLUMN inlay_maengel TEXT;
  `,
  // 49: Erinnerung an fehlende Zustandsbewertungen – Zeitpunkt und Anzahl der letzten Erinnerung (JSON)
  `
  ALTER TABLE benutzer ADD COLUMN zustand_erinnerung TEXT;
  `,
  // 50: „Nur OVP“ (leere Hülle/Verpackung) gehört nicht zur Sammlung – eigener Bestand, zählt nicht zu Wert und Statistik
  `
  UPDATE artikel SET bestand = 'verpackung' WHERE vollstaendigkeit = 'nur_ovp' AND bestand = 'besitz';
  `,
  // 51: Sitzungen der Apps (Token statt Cookie) und ihr Schlüssel nur für Dateien (Bilder in <img> ohne Kopfzeile)
  `
  ALTER TABLE sitzungen ADD COLUMN art TEXT NOT NULL DEFAULT 'web';
  ALTER TABLE sitzungen ADD COLUMN dateischluessel_hash TEXT;
  CREATE UNIQUE INDEX idx_sitzungen_dateischluessel ON sitzungen (dateischluessel_hash);
  `,
  // 52: Ideen & Fehlermeldungen: woher gemeldet (App iOS/Android, Homescreen-App, Browser + Gerät)
  `
  ALTER TABLE ideen ADD COLUMN umgebung TEXT;
  `,
  // Lieferumfang je Ausgabe (Variante): welche Beilagen zu einer Sonderausgabe gehören (JSON { artbook: 1, zweite_disc: 1 … }),
  // dazu Vorschläge von Sammlern (optional mit Foto, das nach der Entscheidung gelöscht wird) und der KI-Fotoprüfung
  `
  ALTER TABLE katalog_varianten ADD COLUMN lieferumfang TEXT;
  CREATE TABLE lieferumfang_vorschlaege (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    variante_id  INTEGER NOT NULL REFERENCES katalog_varianten (id) ON DELETE CASCADE,
    benutzer_id  INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    lieferumfang TEXT    NOT NULL,                         -- JSON wie katalog_varianten.lieferumfang
    begruendung  TEXT,
    foto         TEXT,                                     -- Beleg, nur bis zur Entscheidung
    quelle       TEXT    NOT NULL DEFAULT 'sammler',       -- sammler, ki
    status       TEXT    NOT NULL DEFAULT 'offen',         -- offen, uebernommen, abgelehnt
    erstellt_am  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_lieferumfang_vorschlaege ON lieferumfang_vorschlaege (status, variante_id);
  `,
  // Merch (vierter Artikeltyp): Kategorie und – optional – das Spiel, zu dem der Gegenstand gehört („gehört zu Zelda“). Der Spiel-Katalogeintrag
  // steht bewusst in einer eigenen Spalte: katalog_id bleibt der eigene Eintrag des Gegenstands, damit er nicht als Besitz des Spiels zählt.
  `
  ALTER TABLE artikel ADD COLUMN merch_kategorie TEXT;
  ALTER TABLE artikel ADD COLUMN spiel_katalog_id INTEGER REFERENCES katalog (id) ON DELETE SET NULL;
  CREATE INDEX idx_artikel_spiel_katalog ON artikel (spiel_katalog_id);
  `,
  // Frühere Titel eines Katalogeintrags (JSON-Liste): Wird ein Eintrag umbenannt, bleibt der alte Titel in der Suche auffindbar
  `
  ALTER TABLE katalog ADD COLUMN weitere_titel TEXT;
  `,
  // CSV-Import und Suche gleichen auch über den Originaltitel ab – ohne Index wäre das bei großem Katalog eine volle Suche je Zeile
  `
  CREATE INDEX IF NOT EXISTS idx_katalog_titel_original ON katalog (titel_original COLLATE NOCASE);
  `,  // Figurenserien für Merch (z. B. Monster in my Pocket, Funko Pop!): Serie → Unterserie (Nummernbereich, Hersteller, Jahr, Farbpalette) →
  // Figur (Katalogeintrag mit serie_id und Nummer) → Farbe (Ausgabe der Figur; die Spalte „selten“ wird nicht mehr genutzt)
  `
  CREATE TABLE serien (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    name             TEXT    NOT NULL,
    ueber_id         INTEGER REFERENCES serien (id) ON DELETE CASCADE,
    merch_kategorie  TEXT,
    hersteller       TEXT,
    jahr             INTEGER,
    nummer_praefix   TEXT,
    nummer_von       INTEGER,
    nummer_bis       INTEGER,
    nicht_erschienen TEXT,
    hinweis          TEXT,
    farben           TEXT,
    sortierung       INTEGER NOT NULL DEFAULT 0,
    status           TEXT    NOT NULL DEFAULT 'privat',
    erstellt_von     INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
    erstellt_am      TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_serien_ueber ON serien (ueber_id, sortierung);
  ALTER TABLE katalog ADD COLUMN serie_id INTEGER REFERENCES serien (id) ON DELETE SET NULL;
  ALTER TABLE katalog ADD COLUMN serien_nummer TEXT;
  CREATE INDEX idx_katalog_serie ON katalog (serie_id);
  ALTER TABLE katalog_varianten ADD COLUMN selten INTEGER NOT NULL DEFAULT 0;
  INSERT INTO serien (name, merch_kategorie, hersteller, jahr, hinweis, sortierung, status)
    VALUES ('Monster in my Pocket', 'figur', 'Matchbox', 1990, 'Kleine Monsterfiguren in vielen Farben; ab 1996 von Vivid Imaginations', 0, 'freigegeben');
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 1', id, 'figur', 'Matchbox', 1990, '#', 1, 48, NULL, NULL, '[{"name":"Hellolive","hex":"#9aa83a"},{"name":"Rot","hex":"#d0281a"},{"name":"Gelb","hex":"#f3d21b"},{"name":"Dunkellila","hex":"#6a4c9c"},{"name":"Neongrün","hex":"#5fe03a"},{"name":"Hellrot","hex":"#f0553a"},{"name":"Neongelb (Chartreuse)","hex":"#e6f01e"},{"name":"Helllila (Thistle)","hex":"#c86fa6"}]', 1, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 1 – Secret Monster', id, 'figur', 'Matchbox', NULL, NULL, NULL, NULL, NULL, 'Geheime Monster zur Serie 1', NULL, 2, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 2', id, 'figur', 'Matchbox', NULL, '#', 49, 72, NULL, NULL, NULL, 3, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 3', id, 'figur', 'Matchbox', NULL, '#', 73, 96, '82-96', '#73–81 nur als Beigaben (Premiums), #82–96 nie erschienen', NULL, 4, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 4 – Super Scary', id, 'figur', 'Matchbox', NULL, '#', 97, 120, NULL, NULL, NULL, 5, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 5 – Super Creepies', id, 'figur', 'Matchbox', 1992, '#', 121, 144, NULL, NULL, NULL, 6, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 6 – Dinosaurs', id, 'figur', 'Matchbox', 1993, '#', 145, 168, NULL, NULL, NULL, 7, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 6b – Secret Skeleton Dinosaurs', id, 'figur', 'Matchbox', 1994, '#', 145, 168, NULL, 'Gleiche Nummern wie Serie 6', NULL, 8, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Serie 7 – Space Aliens', id, 'figur', 'Matchbox', 1994, '#', 169, 184, NULL, NULL, NULL, 9, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Monster Wrestlers in my Pocket', id, 'figur', 'Matchbox', 1995, 'W', 1, 42, NULL, 'W1–W9 als Cereal-Beigaben in Großbritannien, W10–W42 im Handel in Großbritannien', NULL, 10, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Monster Sport Stars in my Pocket', id, 'figur', 'Vivid Imaginations', 1996, NULL, NULL, NULL, NULL, 'Cereal-Beigaben in Großbritannien', NULL, 11, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Monster Ninja Warriors in my Pocket', id, 'figur', 'Vivid Imaginations', 1996, NULL, NULL, NULL, NULL, 'Im Handel in Großbritannien und Skandinavien', NULL, 12, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  INSERT INTO serien (name, ueber_id, merch_kategorie, hersteller, jahr, nummer_praefix, nummer_von, nummer_bis, nicht_erschienen, hinweis, farben, sortierung, status)
    SELECT 'Späte Dinosaurier', id, 'figur', 'Vivid Imaginations', NULL, NULL, NULL, NULL, NULL, 'In Großbritannien erschienen, bisher wenig bekannt', NULL, 13, 'freigegeben' FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL;
  `,
  // Farbvarianten nur für Serien, bei denen es sie gibt (z. B. Monster in my Pocket – nicht bei Funko Pop!)
  `
  ALTER TABLE serien ADD COLUMN mit_farben INTEGER NOT NULL DEFAULT 0;
  UPDATE serien SET mit_farben = 1 WHERE name = 'Monster in my Pocket' OR ueber_id IN (SELECT id FROM serien WHERE name = 'Monster in my Pocket');
  `,
  // Belegfotos auch für vorgeschlagene Farben einer Figur (ohne Foto prüft die Moderation nicht)
  `
  ALTER TABLE vorschlag_fotos ADD COLUMN variante_id INTEGER;
  CREATE INDEX idx_vorschlag_fotos_variante ON vorschlag_fotos (variante_id);
  `,
  // „Meine Serien“: Hauptserien, denen ein Sammler folgt (dazu kommen automatisch Serien mit eigenen Figuren)
  `
  CREATE TABLE serien_folgen (
    benutzer_id INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    serie_id    INTEGER NOT NULL REFERENCES serien (id) ON DELETE CASCADE,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (benutzer_id, serie_id)
  );
  `,
  // Nachträgliche Katalog-Zuordnung (z. B. nach einem CSV-Import): wann zuletzt vergeblich versucht bzw. zugeordnet
  `
  ALTER TABLE artikel ADD COLUMN katalog_abgleich_am TEXT;
  `,
  // Früher: Monster-in-my-Pocket-Figuren (eingespielt; heute gibt es dafür Datenpakete, siehe stammdaten/pakete)
  () => {},
  // Datenpakete: welche eingespielt sind (Name und Prüfsumme des Inhalts)
  `
  CREATE TABLE datenpakete (
    name           TEXT PRIMARY KEY,
    pruefsumme     TEXT NOT NULL,
    eingespielt_am TEXT NOT NULL
  );
  `,
  // Suchtext: Titel, Originaltitel und frühere Titel vorab normalisiert (wie normSql) – die Suche vergleicht nur noch diese
  // eine Spalte, statt für jede Zeile die Ersetzungen neu zu rechnen (bei großem Katalog sekundenlang je Suche).
  // Ändert sich normSql, braucht es eine neue Migration, die die Spalte und die Trigger neu anlegt.
  (db) => {
    const ausdruck = (z) => `${normSql(`${z}titel`)} || '|' || ${normSql(`${z}titel_original`)} || '|' || ${normSql(`${z}weitere_titel`)}`;
    db.exec(`
      ALTER TABLE katalog ADD COLUMN suchtext TEXT;
      UPDATE katalog SET suchtext = ${ausdruck('')};
      CREATE TRIGGER katalog_suchtext_neu AFTER INSERT ON katalog BEGIN
        UPDATE katalog SET suchtext = ${ausdruck('NEW.')} WHERE id = NEW.id;
      END;
      CREATE TRIGGER katalog_suchtext_aendern AFTER UPDATE OF titel, titel_original, weitere_titel ON katalog BEGIN
        UPDATE katalog SET suchtext = ${ausdruck('NEW.')} WHERE id = NEW.id;
      END;
    `);
  },
  // Eigene Katalogbeiträge eines Nutzers (Erfolge, Datenauskunft) – ohne Index ein Durchlauf durch den ganzen Katalog
  `
  CREATE INDEX IF NOT EXISTS idx_katalog_erstellt_von ON katalog (erstellt_von) WHERE erstellt_von IS NOT NULL;
  `,
  // Figurenserie ↔ Spiel (z. B. Monster in My Pocket ↔ das NES-Spiel von 1992): je Serie beliebig viele Spiele
  `
  CREATE TABLE serien_spiele (
    serie_id   INTEGER NOT NULL REFERENCES serien (id) ON DELETE CASCADE,
    katalog_id INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    PRIMARY KEY (serie_id, katalog_id)
  );
  CREATE INDEX idx_serien_spiele_katalog ON serien_spiele (katalog_id);
  `,
  // Anhänge zu Ideen (z. B. „Import-Vorlage anfragen“: Screenshots des Export-Dialogs, kurze Beispieldatei).
  // Nur für Einreicher und Administration sichtbar; werden gelöscht, sobald die Idee entschieden ist.
  `
  CREATE TABLE ideen_anhaenge (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    idee_id     INTEGER NOT NULL REFERENCES ideen (id) ON DELETE CASCADE,
    benutzer_id INTEGER REFERENCES benutzer (id) ON DELETE CASCADE,
    datei       TEXT    NOT NULL UNIQUE,
    art         TEXT    NOT NULL,          -- bild, text
    name        TEXT,
    groesse     INTEGER NOT NULL DEFAULT 0,
    erstellt_am TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_ideen_anhaenge_idee ON ideen_anhaenge (idee_id);
  `,
  // Jugendschutz (Deutschland): indiziert, beschlagnahmt oder vom Index gestrichen – mit Jahren, gepflegt von der Moderation
  `
  ALTER TABLE katalog ADD COLUMN jugendschutz TEXT;
  ALTER TABLE katalog ADD COLUMN jugendschutz_seit INTEGER;
  ALTER TABLE katalog ADD COLUMN jugendschutz_bis INTEGER;
  CREATE INDEX idx_katalog_jugendschutz ON katalog (jugendschutz) WHERE jugendschutz IS NOT NULL;
  `,
  // Importe merken, damit sie sich rückgängig machen lassen (z. B. wenn vieles falsch zugeordnet wurde)
  `
  CREATE TABLE importe (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    benutzer_id     INTEGER NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
    quelle          TEXT    NOT NULL DEFAULT 'csv',
    datei           TEXT,
    anzahl          INTEGER NOT NULL DEFAULT 0,
    erstellt_am     TEXT    NOT NULL DEFAULT (datetime('now')),
    rueckgaengig_am TEXT
  );
  CREATE INDEX idx_importe_benutzer ON importe (benutzer_id, id);
  ALTER TABLE artikel ADD COLUMN import_id INTEGER REFERENCES importe (id) ON DELETE SET NULL;
  CREATE INDEX idx_artikel_import ON artikel (import_id) WHERE import_id IS NOT NULL;
  `,
  // Cover je Region: PAL-EU, NTSC-U, NTSC-J … (z. B. aus den regionalen Fassungen bei IGDB). Das Katalog-Cover bleibt der Rückfall.
  `
  CREATE TABLE katalog_cover (
    katalog_id INTEGER NOT NULL REFERENCES katalog (id) ON DELETE CASCADE,
    region     TEXT    NOT NULL,              -- Wert aus REGIONEN, z. B. pal_eu
    url        TEXT    NOT NULL,
    quelle     TEXT    NOT NULL DEFAULT 'igdb',
    PRIMARY KEY (katalog_id, region, quelle)
  );
  `,
  // Monster in my Pocket: „Serie 1 – Secret Monster“ war nur ein Hinweis auf Nr. 12 (Jotun Troll) der ersten Serie, keine eigene Unterserie.
  // Die doppelte Figur wird mit Nr. 12 der Serie 1 zusammengeführt (Exemplare wandern mit), die Unterserie entfällt, der Hinweis bleibt an Serie 1.
  (db) => {
    const mimp = db.prepare("SELECT id FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL").pluck().get();
    const geheim = mimp ? db.prepare("SELECT id FROM serien WHERE ueber_id = ? AND name LIKE 'Serie 1 % Secret Monster'").pluck().get(mimp) : null;
    if (!geheim) return;
    const serie1 = db.prepare("SELECT id, hinweis FROM serien WHERE ueber_id = ? AND name = 'Serie 1'").get(mimp);
    const ziel = serie1 ? db.prepare("SELECT id FROM katalog WHERE serie_id = ? AND serien_nummer = '12'").pluck().get(serie1.id) : null;
    const tabelleDa = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
    for (const figur of db.prepare('SELECT id FROM katalog WHERE serie_id = ?').pluck().all(geheim)) {
      if (!ziel) { db.prepare('UPDATE katalog SET serie_id = NULL WHERE id = ?').run(figur); continue; }
      db.prepare('UPDATE artikel SET katalog_id = ? WHERE katalog_id = ?').run(ziel, figur);
      if (tabelleDa('wunschliste')) db.prepare('UPDATE OR IGNORE wunschliste SET katalog_id = ? WHERE katalog_id = ?').run(ziel, figur);
      db.prepare('DELETE FROM katalog WHERE id = ? AND NOT EXISTS (SELECT 1 FROM artikel WHERE katalog_id = ?)').run(figur, figur);
    }
    db.prepare('UPDATE katalog SET serie_id = NULL WHERE serie_id = ?').run(geheim);
    db.prepare('DELETE FROM serien WHERE id = ?').run(geheim);
    if (serie1 && !serie1.hinweis) db.prepare('UPDATE serien SET hinweis = ? WHERE id = ?').run('Nr. 12 Jotun Troll war das „Secret Monster“ der ersten Serie.', serie1.id);
  },
  // Monster in my Pocket: „Serie 6b – Secret Skeleton Dinosaurs“ war nur eine eigene Seite für die Raritäten der Serie 6 (dieselben Nummern
  // 145–168 als Skelett-Ausführung). Die Skelett-Farben werden Farben der Figuren in Serie 6 („Skelett Gelb“ …), Exemplare, Fotos und
  // Wunschlisten wandern mit, die Unterserie entfällt.
  // Dazu: amiibo-Karten sind Sammelkarten (neue Merch-Kategorie „karte“) – bei ihnen wird nach Vorder- und Rückseite gefragt, nicht nach der Figur.
  (db) => {
    db.prepare(`UPDATE serien SET merch_kategorie = 'karte' WHERE merch_kategorie = 'spielfigur' AND (name LIKE '%Card%' OR name LIKE '%(Karten)%')
      AND ueber_id IN (SELECT id FROM serien WHERE name = 'amiibo' AND ueber_id IS NULL)`).run();
    db.prepare(`UPDATE artikel SET merch_kategorie = 'karte' WHERE COALESCE(merch_kategorie, 'spielfigur') = 'spielfigur' AND typ = 'merch'
      AND katalog_id IN (SELECT k.id FROM katalog k JOIN serien s ON s.id = k.serie_id WHERE s.merch_kategorie = 'karte')`).run();
    const mimp = db.prepare("SELECT id FROM serien WHERE name = 'Monster in my Pocket' AND ueber_id IS NULL").pluck().get();
    const quelle = mimp ? db.prepare("SELECT * FROM serien WHERE ueber_id = ? AND name LIKE 'Serie 6b%'").get(mimp) : null;
    const ziel = mimp ? db.prepare("SELECT * FROM serien WHERE ueber_id = ? AND name LIKE 'Serie 6 %' AND name NOT LIKE 'Serie 6b%'").get(mimp) : null;
    if (!quelle || !ziel) return;
    const tabelleDa = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
    const skelett = (name) => `Skelett ${name}`;
    const farbenLesen = (json) => { try { const f = JSON.parse(json || '[]'); return Array.isArray(f) ? f : []; } catch { return []; } };
    // Palette der Serie 6 um die Skelett-Farben ergänzen
    const palette = farbenLesen(ziel.farben);
    for (const f of farbenLesen(quelle.farben)) if (f?.name && !palette.some((p) => p.name === skelett(f.name))) palette.push({ name: skelett(f.name), hex: f.hex ?? null });
    db.prepare('UPDATE serien SET farben = ?, mit_farben = 1 WHERE id = ?').run(palette.length ? JSON.stringify(palette) : null, ziel.id);
    const zielFigur = db.prepare('SELECT id FROM katalog WHERE serie_id = ? AND serien_nummer = ?').pluck();
    const variante = db.prepare('SELECT id FROM katalog_varianten WHERE katalog_id = ? AND (farbe = ? OR bezeichnung = ?)').pluck();
    const neueVariante = db.prepare('INSERT INTO katalog_varianten (katalog_id, bezeichnung, farbe, status, erstellt_von) VALUES (?, ?, ?, ?, ?) RETURNING id').pluck();
    for (const f of db.prepare('SELECT id, serien_nummer FROM katalog WHERE serie_id = ?').all(quelle.id)) {
      const zielId = f.serien_nummer ? zielFigur.get(ziel.id, f.serien_nummer) : null;
      if (!zielId) { db.prepare('UPDATE katalog SET serie_id = ? WHERE id = ?').run(ziel.id, f.id); continue; } // keine Entsprechung: Figur zieht um
      for (const v of db.prepare('SELECT * FROM katalog_varianten WHERE katalog_id = ?').all(f.id)) {
        const name = skelett(v.farbe || v.bezeichnung);
        const neu = variante.get(zielId, name, name) ?? neueVariante.get(zielId, name, name, v.status, v.erstellt_von);
        db.prepare('UPDATE artikel SET katalog_id = ?, variante_id = ? WHERE katalog_id = ? AND variante_id = ?').run(zielId, neu, f.id, v.id);
        db.prepare('UPDATE medien SET katalog_id = ?, variante_id = ? WHERE katalog_id = ? AND variante_id = ?').run(zielId, neu, f.id, v.id);
      }
      db.prepare('UPDATE artikel SET katalog_id = ? WHERE katalog_id = ?').run(zielId, f.id);
      db.prepare('UPDATE medien SET katalog_id = ? WHERE katalog_id = ?').run(zielId, f.id);
      if (tabelleDa('wunschliste')) db.prepare('UPDATE OR IGNORE wunschliste SET katalog_id = ? WHERE katalog_id = ?').run(zielId, f.id);
      db.prepare('DELETE FROM katalog WHERE id = ? AND NOT EXISTS (SELECT 1 FROM artikel WHERE katalog_id = ?)').run(f.id, f.id);
    }
    db.prepare('UPDATE katalog SET serie_id = NULL WHERE serie_id = ?').run(quelle.id);
    db.prepare('DELETE FROM serien WHERE id = ?').run(quelle.id);
    if (!ziel.hinweis) db.prepare('UPDATE serien SET hinweis = ? WHERE id = ?').run('Die „Secret Skeleton Dinosaurs“ (Raritäten) sind als Skelett-Farben bei den Figuren erfasst.', ziel.id);
  },
  // Plattform am Foto: Ein Spiel ist ein Katalogeintrag für alle Plattformen – PS4-Fotos sollen beim PS5-Exemplar nicht als
  // vorhanden gelten. Bestehende Fotos: Hat der Hochladende das Spiel nur auf einer Plattform, bekommt das Foto diese (sonst bleibt es offen).
  // Als Funktion wiederholbar (Tests lassen die letzten Migrationen erneut laufen).
  (db) => {
    const spalten = db.prepare('PRAGMA table_info(medien)').all().map((sp) => sp.name);
    if (!spalten.includes('plattform_id')) db.exec('ALTER TABLE medien ADD COLUMN plattform_id INTEGER REFERENCES plattformen (id) ON DELETE SET NULL');
    db.exec(`UPDATE medien SET plattform_id = (
        SELECT MIN(a.plattform_id) FROM artikel a WHERE a.benutzer_id = medien.benutzer_id AND a.katalog_id = medien.katalog_id AND a.plattform_id IS NOT NULL)
      WHERE plattform_id IS NULL AND benutzer_id IS NOT NULL AND art LIKE 'foto\\_%' ESCAPE '\\'
        AND (SELECT COUNT(DISTINCT a.plattform_id) FROM artikel a WHERE a.benutzer_id = medien.benutzer_id AND a.katalog_id = medien.katalog_id
          AND a.plattform_id IS NOT NULL) = 1`);
  },
  // Fassung am Foto (z. B. „Platinum“): wird beim Hochladen vom Exemplar übernommen, damit ein Platinum-Cover nicht beim
  // Erstauflage-Exemplar erscheint. Bestehende Spielfotos: Hat der Hochladende den Eintrag nur in einer Fassung (und die ist
  // keine Erstauflage), bekommt das Foto diese. Als Funktion wiederholbar.
  (db) => {
    const spalten = db.prepare('PRAGMA table_info(medien)').all().map((sp) => sp.name);
    if (!spalten.includes('edition')) db.exec('ALTER TABLE medien ADD COLUMN edition TEXT');
    const exemplare = `FROM artikel a WHERE a.benutzer_id = medien.benutzer_id AND a.katalog_id = medien.katalog_id AND a.typ IN ('spiel', 'konsole')
        AND (medien.plattform_id IS NULL OR a.plattform_id IS NULL OR a.plattform_id = medien.plattform_id)`;
    db.exec(`UPDATE medien SET edition = (SELECT MIN(NULLIF(TRIM(a.edition), '')) ${exemplare})
      WHERE edition IS NULL AND benutzer_id IS NOT NULL AND art LIKE 'foto\\_%' ESCAPE '\\'
        AND (SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(a.edition), ''), '')) ${exemplare}) = 1`);
  },
  // Hatte das Original eines Fotos Kameradaten (Hersteller/Modell)? 1 = ja, 0 = nein, NULL = unbekannt (vor diesem Update).
  // Nur der Hinweis wird gespeichert, die Metadaten selbst werden weiterhin entfernt. Als Funktion wiederholbar.
  (db) => {
    const spalten = db.prepare('PRAGMA table_info(medien)').all().map((sp) => sp.name);
    if (!spalten.includes('kamera_daten')) db.exec('ALTER TABLE medien ADD COLUMN kamera_daten INTEGER');
  },
  // Fotos freistellen (Warteschlange, Spalten an benutzer und medien) – siehe freistellenMigrieren
  (db) => freistellenMigrieren(db),
  // Freistellen: Tageslimit je Helfer-Gerät und wer einen Auftrag erledigt hat – siehe freistellenLimitMigrieren
  (db) => freistellenLimitMigrieren(db),
  // Nachholen: Beide Freistell-Migrationen standen kurz mitten in der Liste. Bestehende Datenbanken haben sie dadurch
  // übersprungen (und stattdessen die letzten beiden Migrationen erneut ausgeführt) – ihr Stand ist schon um zwei weiter.
  // Wiederholbar, auf Datenbanken mit allen Spalten ohne Wirkung.
  (db) => freistellenLimitMigrieren(db),
  // Freistellen auf Wunsch: Discs und Verpackungen von Disc-Spielen kommen nicht mehr automatisch in die Warteschlange
  // (Fehlerquote zu hoch), nur wenn der Fotograf es anfordert – manuell = 1. Wiederholbar.
  (db) => {
    freistellenLimitMigrieren(db);
    if (!spaltenVon(db, 'freistell_auftraege').includes('manuell')) db.exec('ALTER TABLE freistell_auftraege ADD COLUMN manuell INTEGER NOT NULL DEFAULT 0');
  },
  // Avatar: gewähltes Symbol und Farbe (aus festen Listen) oder eigenes Bild (verkleinert, ohne Metadaten). Wiederholbar.
  (db) => {
    const spalten = spaltenVon(db, 'benutzer');
    for (const sp of ['avatar_symbol', 'avatar_farbe', 'avatar_datei']) if (!spalten.includes(sp)) db.exec(`ALTER TABLE benutzer ADD COLUMN ${sp} TEXT`);
  },
  // Exemplar am Foto: Am eigenen Exemplar erscheinen nur dessen Fotos. Bestehende Fotos: Hat der Fotograf genau ein Exemplar
  // dieses Eintrags, gehört das Foto dazu (sonst bleibt es offen). Wiederholbar.
  (db) => {
    if (!spaltenVon(db, 'medien').includes('artikel_id')) db.exec('ALTER TABLE medien ADD COLUMN artikel_id INTEGER REFERENCES artikel (id) ON DELETE SET NULL');
    db.exec(`UPDATE medien SET artikel_id = (SELECT MIN(a.id) FROM artikel a WHERE a.benutzer_id = medien.benutzer_id AND a.katalog_id = medien.katalog_id)
      WHERE artikel_id IS NULL AND benutzer_id IS NOT NULL
        AND (SELECT COUNT(*) FROM artikel a WHERE a.benutzer_id = medien.benutzer_id AND a.katalog_id = medien.katalog_id) = 1`);
  },
  // Region am Foto (PAL-DE, PAL-UK …): Cover und Hüllen unterscheiden sich je Land. Bestehende Fotos übernehmen die Region ihres
  // Exemplars, sonst die ihrer Variante. Wiederholbar.
  (db) => {
    if (!spaltenVon(db, 'medien').includes('region')) db.exec('ALTER TABLE medien ADD COLUMN region TEXT');
    db.exec(`UPDATE medien SET region = COALESCE((SELECT a.region FROM artikel a WHERE a.id = medien.artikel_id),
        (SELECT v.region FROM katalog_varianten v WHERE v.id = medien.variante_id))
      WHERE region IS NULL`);
  },
  // Werkstatt: offene Defekte im Wartungsverlauf („Laser liest nicht“) mit Suchbegriff fürs Ersatzteil; behoben = normaler Eintrag
  (db) => {
    const spalten = spaltenVon(db, 'wartungen');
    if (!spalten.includes('offen')) db.exec('ALTER TABLE wartungen ADD COLUMN offen INTEGER NOT NULL DEFAULT 0');
    if (!spalten.includes('teil')) db.exec('ALTER TABLE wartungen ADD COLUMN teil TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_wartungen_offen ON wartungen (benutzer_id) WHERE offen = 1');
  },
  // Übrig gebliebene Katalogeinträge des Tour-Beispiels („Super Mario World (Beispiel)“) ohne Exemplar aufräumen –
  // ab jetzt verschwinden sie mit dem Beispiel selbst
  (db) => {
    for (const id of db.prepare("SELECT id FROM katalog WHERE quelle = 'eigen' AND status = 'privat' AND titel LIKE '% (Beispiel)'").pluck().all()) loescheWennUngenutzt(db, id);
  },
  // Konvolute: erwartete Anzahl Teile und „abgeschlossen“ (alles daraus erfasst – aus der Auswahl beim Eintragen verschwunden)
  (db) => {
    const spalten = spaltenVon(db, 'konvolute');
    if (!spalten.includes('teile')) db.exec('ALTER TABLE konvolute ADD COLUMN teile INTEGER');
    if (!spalten.includes('abgeschlossen_am')) db.exec('ALTER TABLE konvolute ADD COLUMN abgeschlossen_am TEXT');
  },
  // Merch hat keine Region – versehentlich gespeicherte Voreinstellung (PAL-DE) an Exemplaren und ihren Fotos entfernen
  `UPDATE medien SET region = NULL WHERE artikel_id IN (SELECT id FROM artikel WHERE typ = 'merch');
   UPDATE artikel SET region = NULL WHERE typ = 'merch';`,
  // Region des Exemplars nachträglich geändert, seine Fotos blieben bei der alten: angleichen, wenn alle Fotos des Exemplars
  // noch dieselbe Region haben (dann wurde keines von Hand umgestellt). Ab jetzt zieht das Ändern am Exemplar sie mit.
  `UPDATE medien SET region = (SELECT a.region FROM artikel a WHERE a.id = medien.artikel_id)
   WHERE artikel_id IN (SELECT a.id FROM artikel a WHERE a.region IS NOT NULL AND a.typ != 'merch'
     AND (SELECT COUNT(DISTINCT m.region) FROM medien m WHERE m.artikel_id = a.id) = 1
     AND NOT EXISTS (SELECT 1 FROM medien m WHERE m.artikel_id = a.id AND (m.region IS NULL OR m.region = a.region)))`,
  // Beim Annehmen von Plattform-Vorschlägen abgeschnittene Kurznamen („Radofin 3011 (Jeux V“) → Name ohne Klammerzusatz
  `UPDATE plattformen SET kurz = trim(substr(name, 1, instr(name, ' (') - 1))
   WHERE length(name) > 20 AND kurz = substr(name, 1, 20) AND instr(name, ' (') > 1`,
  // Zweiter Barcode je Exemplar (z. B. Aufkleber über dem aufgedruckten Code)
  (db) => {
    if (!spaltenVon(db, 'artikel').includes('barcode2')) db.exec('ALTER TABLE artikel ADD COLUMN barcode2 TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_artikel_barcode2 ON artikel (barcode2) WHERE barcode2 IS NOT NULL');
  },
  // Barcode lernt die Ausgabe: Region, Variante und Fassung (aus den vorhandenen Exemplaren nachgetragen)
  (db) => {
    const spalten = spaltenVon(db, 'barcode_zuordnungen');
    if (!spalten.includes('region')) db.exec('ALTER TABLE barcode_zuordnungen ADD COLUMN region TEXT');
    if (!spalten.includes('variante_id')) db.exec('ALTER TABLE barcode_zuordnungen ADD COLUMN variante_id INTEGER REFERENCES katalog_varianten (id) ON DELETE SET NULL');
    if (!spalten.includes('edition')) db.exec('ALTER TABLE barcode_zuordnungen ADD COLUMN edition TEXT');
    for (const feld of ['barcode', 'barcode2']) {
      db.exec(`UPDATE barcode_zuordnungen SET
        region = COALESCE(region, (SELECT a.region FROM artikel a WHERE a.${feld} = barcode_zuordnungen.code AND a.katalog_id = barcode_zuordnungen.katalog_id
          AND a.benutzer_id = barcode_zuordnungen.benutzer_id ORDER BY a.id DESC LIMIT 1)),
        variante_id = COALESCE(variante_id, (SELECT a.variante_id FROM artikel a WHERE a.${feld} = barcode_zuordnungen.code AND a.katalog_id = barcode_zuordnungen.katalog_id
          AND a.benutzer_id = barcode_zuordnungen.benutzer_id ORDER BY a.id DESC LIMIT 1)),
        edition = COALESCE(edition, (SELECT a.edition FROM artikel a WHERE a.${feld} = barcode_zuordnungen.code AND a.katalog_id = barcode_zuordnungen.katalog_id
          AND a.benutzer_id = barcode_zuordnungen.benutzer_id ORDER BY a.id DESC LIMIT 1))`);
    }
  },
  // Beim Wechsel des Katalogeintrags blieben die Fotos des Exemplars am alten Eintrag: nachziehen. Freigegebene prüft die
  // Moderation am neuen Eintrag erneut (außer eigene des Moderationsteams) – wie beim Wechsel selbst (fotosMitnehmen)
  (db) => fotosNachziehen(db),
  // Fassung erst nach den Fotos am Exemplar eingetragen: an die Fotos weitergeben
  (db) => fotoFassungNachtragen(db),
];

/**
 * Fassung des Exemplars an seine Fotos ohne Fassung weitergeben, wenn keines eine eigene hat (Migration). Freigegebene Fotos
 * normaler Benutzer bleiben: Die Fassung ist freier Text, den dort niemand geprüft hat.
 */
export function fotoFassungNachtragen(db) {
  db.exec(`UPDATE medien SET edition = (SELECT substr(trim(a.edition), 1, 60) FROM artikel a WHERE a.id = medien.artikel_id)
    WHERE edition IS NULL
      AND (sichtbarkeit <> 'freigegeben' OR benutzer_id IN (SELECT id FROM benutzer WHERE rolle IN ('moderator', 'admin')))
      AND artikel_id IN (SELECT a.id FROM artikel a WHERE a.typ IN ('spiel', 'konsole') AND trim(COALESCE(a.edition, '')) <> ''
        AND a.benutzer_id = medien.benutzer_id AND NOT EXISTS (SELECT 1 FROM medien m WHERE m.artikel_id = a.id AND m.edition IS NOT NULL))`);
}

/** Fotos, deren Exemplar inzwischen an einem anderen Katalogeintrag hängt, dorthin umziehen (Migration). */
export function fotosNachziehen(db) {
  const falsch = `EXISTS (SELECT 1 FROM artikel a WHERE a.id = medien.artikel_id AND a.benutzer_id = medien.benutzer_id
    AND a.katalog_id IS NOT NULL AND a.katalog_id <> medien.katalog_id)`;
  db.exec(`UPDATE medien SET sichtbarkeit = 'eingereicht', oeffentlich = 0, oeffentlich_offen = oeffentlich_erlaubt
    WHERE sichtbarkeit = 'freigegeben' AND benutzer_id NOT IN (SELECT id FROM benutzer WHERE rolle IN ('moderator', 'admin')) AND ${falsch};
    UPDATE medien SET katalog_id = (SELECT a.katalog_id FROM artikel a WHERE a.id = medien.artikel_id), variante_id = NULL WHERE ${falsch};`);
}

const spaltenVon = (db, tabelle) => db.prepare(`PRAGMA table_info(${tabelle})`).all().map((sp) => sp.name);

/**
 * Fotos freistellen: Helfer-Geräte (Handys mit eingebauter Freistellung) rechnen die Maske, der Server legt sie über das Foto.
 * benutzer.freistellen_helfer = vom Administrator freigeschaltet, freistellen_hilft = Häkchen des Benutzers (Admins/Moderatoren
 * brauchen keine Freischaltung). medien.frei_datei = freigestellte Version (WebP mit Transparenz), frei_status = fertig (zu prüfen),
 * angenommen, abgelehnt. Die Warteschlange hält je Foto höchstens einen Auftrag. Wiederholbar (prüft Spalten und Tabelle).
 */
function freistellenMigrieren(db) {
  const benutzer = spaltenVon(db, 'benutzer');
  if (!benutzer.includes('freistellen_helfer')) db.exec('ALTER TABLE benutzer ADD COLUMN freistellen_helfer INTEGER NOT NULL DEFAULT 0');
  if (!benutzer.includes('freistellen_hilft')) db.exec('ALTER TABLE benutzer ADD COLUMN freistellen_hilft INTEGER NOT NULL DEFAULT 0');
  const medien = spaltenVon(db, 'medien');
  if (!medien.includes('frei_datei')) db.exec('ALTER TABLE medien ADD COLUMN frei_datei TEXT');
  if (!medien.includes('frei_status')) db.exec('ALTER TABLE medien ADD COLUMN frei_status TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS freistell_auftraege (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      medien_id      INTEGER NOT NULL UNIQUE REFERENCES medien (id) ON DELETE CASCADE,
      status         TEXT    NOT NULL DEFAULT 'offen',   -- offen, in_arbeit, fertig, fehler
      reserviert_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL,
      reserviert_bis INTEGER,                            -- Zeitstempel (ms), bis wann der Helfer das Ergebnis liefern muss
      versuche       INTEGER NOT NULL DEFAULT 0,
      erstellt_am    TEXT    NOT NULL DEFAULT (datetime('now')),
      erledigt_am    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_freistell_auftraege_status ON freistell_auftraege (status, reserviert_bis);
  `);
}

/** Freistellen: Tageslimit je Helfer-Gerät (0 = unbegrenzt) und wer einen Auftrag erledigt hat. Wiederholbar, setzt die Warteschlange voraus. */
function freistellenLimitMigrieren(db) {
  freistellenMigrieren(db);
  if (!spaltenVon(db, 'benutzer').includes('freistellen_limit')) db.exec('ALTER TABLE benutzer ADD COLUMN freistellen_limit INTEGER NOT NULL DEFAULT 50');
  if (!spaltenVon(db, 'freistell_auftraege').includes('erledigt_von')) {
    db.exec('ALTER TABLE freistell_auftraege ADD COLUMN erledigt_von INTEGER REFERENCES benutzer (id) ON DELETE SET NULL');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_freistell_auftraege_erledigt ON freistell_auftraege (erledigt_von, erledigt_am)');
}

/**
 * Datenbank öffnen, migrieren und Datenpakete einspielen. Datenbanken im Speicher (Tests) bleiben ohne Datenpakete,
 * damit Suchen und Zählungen in Tests nicht von Hunderten Figuren abhängen; der Paket-Test spielt sie selbst ein.
 */
export function oeffneDatenbank(dateipfad, { datenpakete = dateipfad !== ':memory:' } = {}) {
  if (dateipfad !== ':memory:') {
    fs.mkdirSync(path.dirname(dateipfad), { recursive: true });
  }
  let db;
  try {
    db = new Database(dateipfad);
  } catch (fehler) {
    // Häufigster Fall bei Docker: eingebundener Ordner gehört root, die App läuft aber als Benutzer 1000
    if (fehler.code === 'SQLITE_CANTOPEN' || fehler.code === 'SQLITE_READONLY') {
      const ordner = path.dirname(path.resolve(dateipfad));
      console.error(`\n❌ Die Datenbank ${dateipfad} lässt sich nicht öffnen oder beschreiben.
   Der Ordner ${ordner} muss für den Benutzer beschreibbar sein, unter dem die App läuft${process.getuid ? ` (Benutzer-ID ${process.getuid()})` : ''}.
   Bei Docker mit eingebundenem Ordner auf dem Server z. B.:  chown -R 1000:1000 /pfad/zum/ordner\n`);
    }
    throw fehler;
  }
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migriere(db);
  if (datenpakete) datenpaketeEinspielen(db, DATENPAKETE);
  bekannteSpieleVerknuepfen(db);
  // Statistiken für den Abfrageplaner auffrischen, wo nötig (empfohlen beim Öffnen; begrenzt, damit der Start schnell bleibt) –
  // ohne sie wählt SQLite bei großem Katalog mitunter einen Weg über alle Einträge
  db.pragma('optimize=0x10002');
  return db;
}

function fuehreAus(db, migration) {
  if (typeof migration === 'function') migration(db);
  else db.exec(migration);
}

function migriere(db) {
  const aktuell = db.pragma('user_version', { simple: true });
  for (let i = aktuell; i < MIGRATIONEN.length; i++) {
    db.transaction(() => {
      fuehreAus(db, MIGRATIONEN[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
  // Danach die Migrationen der Zusatzmodule – jedes Modul mit eigenem Versionsstand
  for (const modul of MODULE) {
    const liste = modul.migrationen ?? [];
    const stand = db.prepare('SELECT version FROM modul_versionen WHERE modul = ?').get(modul.name)?.version ?? 0;
    for (let i = stand; i < liste.length; i++) {
      db.transaction(() => {
        fuehreAus(db, liste[i]);
        db.prepare(`INSERT INTO modul_versionen (modul, version) VALUES (?, ?)
          ON CONFLICT (modul) DO UPDATE SET version = excluded.version`).run(modul.name, i + 1);
      })();
    }
  }
}
