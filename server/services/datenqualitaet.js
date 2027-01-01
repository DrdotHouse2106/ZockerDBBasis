// Datenqualität: Wurden Spiele, Konsolen, Zubehör, Merch und Fotos richtig angelegt? Bericht für die Administration (Knopf → JSON-Datei).
// Nur lesend und ohne Personenbezug: Titel, Plattformen und Zahlen – keine Benutzernamen, E-Mail-Adressen oder Konto-IDs.
import { suchWoerter } from './suchwoerter.js';
import { REGIONEN, KATALOG_REGIONEN, PLATTFORMEN } from '../../shared/konstanten.js';

const FASSUNG_IM_TITEL = /(^|[\s([\-–])(platinum|classics|essentials|player'?s choice|greatest hits|best of|budget|pal|ntsc|ovp|cib|sealed)([\s)\]]|$)/i;

/** Vergleichstitel: klein, ohne Satzzeichen und Akzente. */
const norm = (t) => suchWoerter(String(t ?? '').normalize('NFKD').replace(/\p{M}/gu, '')).join(' ');
// Region des Exemplars → Codes der Katalog-Erscheinungsregionen (pal_de, pal_uk … zählen als PAL)
const katalogRegion = (region) => KATALOG_REGIONEN.find((k) => k.value === (String(region).startsWith('pal') ? 'pal' : region));
const regionName = (region) => REGIONEN.find((r) => r.value === region)?.kurz ?? region;
const REGION_IM_TITEL = /\b(ntsc(-?[uj])?|usa|us[- ]?(version|import)|japan|jap|jpn|jp[- ]?(version|import)|import)\b/i;
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Frei eingetippt: kein Katalogeintrag oder ein eigener, den die Moderation (noch) nicht freigegeben hat –
// freigegebene eigene (z. B. Figuren einer Serie, seltene Geräte) zählen wie IGDB-Einträge
const inoffiziell = (s) => !s.katalog_id || (s.quelle === 'eigen' && s.katalog_status !== 'freigegeben');

/** Zeilen nach Titel bündeln: je Titel Anzahl Einträge und Nutzer, die häufigsten zuerst. */
function buendeln(zeilen, schluessel = (z) => norm(z.titel), zusatz = () => ({})) {
  const gruppen = new Map();
  for (const z of zeilen) {
    const k = schluessel(z);
    const g = gruppen.get(k) ?? { titel: z.titel, eintraege: 0, nutzer: new Set(), ...zusatz(z) };
    g.eintraege += 1;
    if (z.benutzer_id != null) g.nutzer.add(z.benutzer_id);
    gruppen.set(k, g);
  }
  const liste = [...gruppen.values()].map((g) => ({ ...g, nutzer: g.nutzer.size })).sort((a, b) => b.eintraege - a.eintraege);
  return { anzahl: zeilen.length, verschiedene_titel: liste.length, beispiele: liste };
}

export function datenqualitaetBericht(db) {
  const plattformen = db.prepare('SELECT id, name, kurz, aliase FROM plattformen').all();
  const plattformName = new Map(plattformen.map((p) => [p.id, p.kurz ?? p.name]));
  // Plattformnamen am Titelende bzw. in Klammern („FIFA 12 PS3“, „Mario Kart (Wii)“) – „Wii Sports“ bleibt unberührt
  const begriffe = [...new Set(plattformen.flatMap((p) => [p.name, p.kurz, ...JSON.parse(p.aliase ?? '[]')]).filter(Boolean).map(norm))]
    .filter((b) => b.length >= 2).sort((a, b) => b.length - a.length);
  const plattformAmEnde = new RegExp(`(?:^|\\s)(${begriffe.map(escape).join('|')})$`);
  const spiele = db.prepare(`
    SELECT a.titel, a.benutzer_id, a.plattform_id, a.katalog_id, a.barcode, a.region, a.bestand, k.titel AS katalog_titel, k.typ AS katalog_typ, k.quelle, k.status AS katalog_status, k.regionen
    FROM artikel a LEFT JOIN katalog k ON k.id = a.katalog_id WHERE a.typ = 'spiel'`).all();
  const katalogPlattformen = new Map();
  for (const z of db.prepare('SELECT katalog_id, plattform_id FROM katalog_plattformen').all()) {
    (katalogPlattformen.get(z.katalog_id) ?? katalogPlattformen.set(z.katalog_id, new Set()).get(z.katalog_id)).add(z.plattform_id);
  }
  const eigene = db.prepare("SELECT id, titel, erstellt_von AS benutzer_id, status FROM katalog WHERE quelle = 'eigen' AND typ = 'spiel'").all();
  const offizielle = new Map(db.prepare("SELECT titel FROM katalog WHERE quelle <> 'eigen' AND typ = 'spiel'").all().map((k) => [norm(k.titel), k.titel]));

  // Alles außer Spielen (Konsolen, Zubehör, Merch, Figuren …) und die Fotos der Exemplare
  const sonstige = db.prepare(`SELECT a.titel, a.typ, a.benutzer_id, a.plattform_id, a.katalog_id, a.region, k.typ AS katalog_typ, k.quelle, k.status AS katalog_status
    FROM artikel a LEFT JOIN katalog k ON k.id = a.katalog_id WHERE a.typ <> 'spiel'`).all();
  const hardware = sonstige.filter((s) => s.typ === 'konsole' || s.typ === 'zubehoer');
  const fotoRegion = db.prepare(`SELECT a.titel, a.typ, a.benutzer_id, a.region, m.region AS foto_region FROM medien m JOIN artikel a ON a.id = m.artikel_id
    WHERE m.region IS NOT NULL AND a.region IS NOT NULL AND m.region <> a.region`).all();
  // Nachträglich aufgenommene Geräte-Plattformen (die festen findet die Online-Suche), die sich nicht als Konsole hinzufügen lassen;
  // Kurznamen, die beim Anlegen abgeschnitten wurden
  const fest = new Set(PLATTFORMEN.map((n) => n.toLowerCase()));
  const ohneKonsole = db.prepare(`SELECT p.name AS titel FROM plattformen p WHERE p.typ IN ('konsole', 'handheld')
    AND NOT EXISTS (SELECT 1 FROM katalog_plattformen kp JOIN katalog k ON k.id = kp.katalog_id WHERE kp.plattform_id = p.id AND k.typ = 'konsole')`).all()
    .filter((p) => !fest.has(p.titel.toLowerCase()));
  const kurzAbgeschnitten = db.prepare("SELECT name AS titel, kurz FROM plattformen WHERE length(kurz) = 20 AND length(name) > 20 AND substr(name, 1, 20) = kurz").all();

  const barcodes = new Map();
  for (const s of spiele.filter((s) => s.barcode && s.katalog_id)) {
    (barcodes.get(s.barcode) ?? barcodes.set(s.barcode, new Map()).get(s.barcode)).set(s.katalog_id, s.katalog_titel);
  }

  const pruefungen = [
    {
      id: 'ohne_katalog', titel: 'Spiele ohne offiziellen Katalogeintrag',
      beschreibung: 'Frei eingetippt (gar kein oder ein nicht freigegebener eigener Katalogeintrag) statt aus dem Katalog gewählt – oft ohne Cover, Werte und Statistik.',
      ...buendeln(spiele.filter((s) => inoffiziell(s))),
    },
    {
      id: 'ohne_plattform', titel: 'Spiele ohne Plattform',
      ...buendeln(spiele.filter((s) => !s.plattform_id)),
    },
    {
      id: 'plattform_passt_nicht', titel: 'Plattform passt nicht zum Katalogeintrag',
      beschreibung: 'Das Spiel steht im Katalog für andere Plattformen (z. B. PS4-Spiel als PS3 eingetragen).',
      ...buendeln(spiele.filter((s) => s.plattform_id && katalogPlattformen.get(s.katalog_id)?.size && !katalogPlattformen.get(s.katalog_id).has(s.plattform_id)),
        (s) => `${s.katalog_id}|${s.plattform_id}`,
        (s) => ({ plattform: plattformName.get(s.plattform_id), katalog: [...katalogPlattformen.get(s.katalog_id)].map((id) => plattformName.get(id)) })),
    },
    {
      id: 'ohne_region', titel: 'Spiele ohne Region',
      beschreibung: 'Keine Region angegeben (PAL, NTSC-U, NTSC-J) – Werte und Preise lassen sich dann nicht der richtigen Fassung zuordnen. Digitale Spiele zählen nicht.',
      ...buendeln(spiele.filter((s) => !s.region && s.bestand !== 'digital')),
    },
    {
      id: 'region_passt_nicht', titel: 'Region passt nicht zum Katalogeintrag',
      beschreibung: 'Laut Katalog ist das Spiel in dieser Region nicht erschienen (z. B. als PAL eingetragen, aber nur in Japan veröffentlicht).',
      ...buendeln(spiele.filter((s) => {
        const codes = katalogRegion(s.region)?.codes;
        let erschienen;
        try { erschienen = JSON.parse(s.regionen ?? 'null'); } catch { erschienen = null; }
        return s.region && codes && Array.isArray(erschienen) && erschienen.length && !erschienen.some((c) => codes.includes(c));
      }), (s) => `${s.katalog_id}|${s.region}`, (s) => ({ region: regionName(s.region), erschienen_in: JSON.parse(s.regionen) })),
    },
    {
      id: 'region_im_titel', titel: 'Region im Titel',
      beschreibung: 'Zusätze wie „US Version“, „NTSC“ oder „Japan“ im Titel statt im Feld Region – oft passt dann auch das Feld Region nicht.',
      ...buendeln(spiele.filter((s) => REGION_IM_TITEL.test(s.titel) && (s.quelle === 'eigen' || !REGION_IM_TITEL.test(s.katalog_titel ?? ''))), undefined, (s) => ({ region: s.region ? regionName(s.region) : null })),
    },
    {
      id: 'plattform_im_titel', titel: 'Plattform im Titel',
      beschreibung: 'Titel endet mit einem Plattformnamen, obwohl die Plattform ein eigenes Feld ist.',
      ...buendeln([...spiele, ...eigene].filter((s) => plattformAmEnde.test(norm(s.titel)) && !plattformAmEnde.test(norm(s.katalog_titel)))),
    },
    {
      id: 'fassung_im_titel', titel: 'Fassung oder Zustand im Titel',
      beschreibung: 'Zusätze wie „Platinum“, „PAL“ oder „OVP“ im Titel statt in den Feldern Fassung, Region oder Zustand.',
      ...buendeln([...spiele, ...eigene].filter((s) => FASSUNG_IM_TITEL.test(s.titel) && !FASSUNG_IM_TITEL.test(s.katalog_titel ?? ''))),
    },
    {
      id: 'falscher_typ', titel: 'Als Spiel angelegt, im Katalog aber kein Spiel',
      ...buendeln(spiele.filter((s) => s.katalog_typ && s.katalog_typ !== 'spiel'), undefined, (s) => ({ katalog_typ: s.katalog_typ })),
    },
    {
      id: 'eigener_doppelt_zum_katalog', titel: 'Eigener Katalogeintrag, den es schon gibt',
      beschreibung: 'Selbst angelegte Spiele mit demselben Titel wie ein vorhandener Katalogeintrag.',
      ...buendeln(eigene.filter((k) => offizielle.has(norm(k.titel)))),
    },
    {
      id: 'eigene_doppelt', titel: 'Eigene Katalogeinträge mehrfach angelegt',
      beschreibung: 'Derselbe Titel wurde mehrfach als eigener Katalogeintrag angelegt.',
      ...(() => { const b = buendeln(eigene); b.beispiele = b.beispiele.filter((g) => g.eintraege > 1); b.verschiedene_titel = b.beispiele.length; b.anzahl = b.beispiele.reduce((n, g) => n + g.eintraege, 0); return b; })(),
    },
    {
      id: 'sonstige_ohne_katalog', titel: 'Konsolen, Zubehör und Merch ohne offiziellen Katalogeintrag',
      beschreibung: 'Frei eingetippt (gar kein oder ein nicht freigegebener eigener Katalogeintrag) – ohne gemeinsame Statistik und Werte.',
      ...buendeln(sonstige.filter((s) => inoffiziell(s)), (s) => `${s.typ}|${norm(s.titel)}`, (s) => ({ typ: s.typ })),
    },
    {
      id: 'hardware_ohne_plattform', titel: 'Konsolen und Zubehör ohne Plattform',
      ...buendeln(hardware.filter((s) => !s.plattform_id), (s) => `${s.typ}|${norm(s.titel)}`, (s) => ({ typ: s.typ })),
    },
    {
      id: 'hardware_ohne_region', titel: 'Konsolen und Zubehör ohne Region',
      beschreibung: 'Konsolen unterscheiden sich je Region (Netzteil, Videonorm, Regionssperre).',
      ...buendeln(hardware.filter((s) => !s.region), (s) => `${s.typ}|${norm(s.titel)}`, (s) => ({ typ: s.typ })),
    },
    {
      id: 'typ_passt_nicht', titel: 'Art passt nicht zum Katalogeintrag',
      beschreibung: 'Z. B. als Zubehör angelegt, im Katalog aber eine Konsole.',
      ...buendeln(sonstige.filter((s) => s.katalog_typ && s.katalog_typ !== s.typ), (s) => `${s.typ}|${s.katalog_id}`, (s) => ({ typ: s.typ, katalog_typ: s.katalog_typ })),
    },
    {
      id: 'merch_mit_region', titel: 'Merch mit Region',
      beschreibung: 'Merch hat keine Region – meist eine versehentlich gespeicherte Voreinstellung.',
      ...buendeln(sonstige.filter((s) => s.typ === 'merch' && s.region)),
    },
    {
      id: 'foto_region_passt_nicht', titel: 'Foto-Region passt nicht zum Exemplar',
      beschreibung: 'Fotos mit anderer Region als ihr Exemplar zählen dort nicht und landen ggf. als Cover der falschen Region im Katalog.',
      ...buendeln(fotoRegion, (s) => `${norm(s.titel)}|${s.region}|${s.foto_region}`, (s) => ({ typ: s.typ, region: regionName(s.region), foto_region: regionName(s.foto_region) })),
    },
    {
      id: 'plattform_ohne_konsole', titel: 'Geräte-Plattform ohne Konsolen-Katalogeintrag',
      beschreibung: 'Das Gerät selbst lässt sich nicht unter „Hinzufügen → Konsole“ finden.',
      ...buendeln(ohneKonsole),
    },
    {
      id: 'kurzname_abgeschnitten', titel: 'Abgeschnittene Plattform-Kurznamen',
      beschreibung: 'Kurzname = die ersten 20 Zeichen des Namens (z. B. „Radofin 3011 (Jeux V“) – in Moderation → Plattformen kürzen.',
      ...buendeln(kurzAbgeschnitten, undefined, (s) => ({ kurz: s.kurz })),
    },
    {
      id: 'barcode_mehrdeutig', titel: 'Barcode an verschiedenen Spielen',
      anzahl: [...barcodes.values()].filter((m) => m.size > 1).length,
      beispiele: [...barcodes].filter(([, m]) => m.size > 1).map(([code, m]) => ({ barcode: code, spiele: [...m.values()] })),
    },
  ];
  return {
    erstellt_am: new Date().toISOString(),
    hinweis: 'Ohne Personenbezug: „nutzer“ ist nur die Anzahl verschiedener Konten. Je Prüfung alle Fundstellen, die häufigsten zuerst.',
    spiele_gesamt: spiele.length,
    sonstige_gesamt: sonstige.reduce((je, s) => ({ ...je, [s.typ]: (je[s.typ] ?? 0) + 1 }), {}),
    eigene_katalogeintraege: eigene.length,
    pruefungen,
  };
}
