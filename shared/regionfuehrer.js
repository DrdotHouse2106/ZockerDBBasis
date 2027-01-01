// PAL-Führer: Frage für Frage zur Region bzw. Ländervariante eines Exemplars (PAL-DE, PAL-UK, NTSC-U …).
// Reine Daten und Logik – die Oberfläche (client/src/komponenten/RegionFuehrer.jsx) zeigt nur Fragen und Ergebnis.
// Jede Antwort führt entweder zur nächsten Frage (`weiter`) oder zu einem Ergebnis (`region` samt `grund`).

/** Sprachen auf Rückseite bzw. Verpackung → Ländervariante innerhalb von PAL. */
const sprachen = (nurDeutsch) => ({
  id: nurDeutsch === 'de' ? 'sprache_alt' : 'sprache',
  frage: 'In welcher Sprache ist die Rückseite der Verpackung (bzw. die Anleitung) geschrieben?',
  hilfe: 'Schau auf die Beschreibung und die Hinweise auf der Rückseite. Mehrere Sprachen stehen oft untereinander oder in kleinen Blöcken.',
  antworten: [
    { text: 'Nur Deutsch', region: nurDeutsch === 'de' ? 'pal_de' : 'pal_at',
      grund: nurDeutsch === 'de' ? 'Deutsche Verpackung ohne Alterskennzeichen: deutsche Fassung.' : 'PEGI statt USK, aber nur Deutsch: Fassung für Österreich bzw. die Schweiz.' },
    { text: 'Nur Englisch', region: 'pal_uk', grund: 'Nur englischer Text: Fassung für Großbritannien (bzw. Irland).' },
    { text: 'Nur Französisch', region: 'pal_fr', grund: 'Nur französischer Text: Fassung für Frankreich.' },
    { text: 'Niederländisch und Französisch', region: 'pal_benelux', grund: 'Niederländisch und Französisch zusammen: Fassung für Belgien, die Niederlande und Luxemburg.' },
    { text: 'Spanisch und/oder Portugiesisch', region: 'pal_es', grund: 'Spanisch bzw. Portugiesisch: Fassung für Spanien und Portugal.' },
    { text: 'Nur Italienisch', region: 'pal_it', grund: 'Nur italienischer Text: Fassung für Italien.' },
    { text: 'Schwedisch, Dänisch, Norwegisch oder Finnisch', region: 'pal_nordic', grund: 'Skandinavische Sprachen: Fassung für Skandinavien.' },
    { text: 'Viele Sprachen (z. B. Deutsch, Französisch, Italienisch …)', region: 'pal_eu', grund: 'Mehrsprachige Verpackung: allgemeine europäische Fassung.' },
  ],
});

const FRAGEN = {
  // Spiele: Das Alterskennzeichen verrät am meisten
  spiel: {
    id: 'alter',
    frage: 'Welches Alterskennzeichen ist auf der Verpackung?',
    hilfe: 'Meist unten links auf der Vorderseite und noch einmal auf der Rückseite. Bei Modulen ohne Hülle steht es oft auf dem Etikett.',
    antworten: [
      { text: 'USK – farbiges Quadrat „USK ab …“', region: 'pal_de', grund: 'Das USK-Kennzeichen gibt es nur auf Fassungen für den deutschen Markt.' },
      { text: 'PEGI – „3“, „7“, „12“, „16“ oder „18“ in einem Quadrat', weiter: 'sprache' },
      { text: 'ELSPA oder BBFC (britische Kennzeichen, z. B. „ELSPA 11+“)', region: 'pal_uk', grund: 'ELSPA und BBFC sind britische Kennzeichen: Fassung für Großbritannien.' },
      { text: 'ESRB – „E“, „T“ oder „M“', region: 'ntsc_u', grund: 'ESRB ist das Kennzeichen in Nordamerika.' },
      { text: 'CERO – „A“, „B“, „C“, „D“ oder „Z“, japanische Schrift', region: 'ntsc_j', grund: 'CERO ist das Kennzeichen in Japan.' },
      { text: 'Gar keins (ältere Spiele) oder weiß nicht', weiter: 'nummer' },
    ],
  },
  // Konsolen und Zubehör: Stecker und Spannung
  geraet: {
    id: 'stecker',
    frage: 'Welchen Stecker hat das Netzteil (bzw. das Netzkabel)?',
    hilfe: 'Bei Zubehör ohne Netzteil (z. B. Controller) wähle „Kein Netzteil“.',
    antworten: [
      { text: 'Eurostecker – zwei runde Stifte', weiter: 'sprache_geraet' },
      { text: 'Britischer Stecker – drei eckige Stifte', region: 'pal_uk', grund: 'Der dreipolige britische Stecker gehört zur Fassung für Großbritannien.' },
      { text: 'Zwei flache Stifte, „120 V“ auf dem Netzteil', region: 'ntsc_u', grund: 'Flacher Stecker mit 120 V: Fassung für Nordamerika.' },
      { text: 'Zwei flache Stifte, „100 V“ oder japanische Schrift', region: 'ntsc_j', grund: '100 V und japanische Beschriftung: Fassung für Japan.' },
      { text: 'Kein Netzteil / weiß nicht', weiter: 'sprache_geraet' },
    ],
  },
  sprache: sprachen('pegi'),
  sprache_alt: sprachen('de'),
  sprache_geraet: { ...sprachen('de'), id: 'sprache_geraet' },
  nummer: {
    id: 'nummer',
    frage: 'Steht auf Modul, Disc oder Rückseite eine Produktnummer?',
    hilfe: 'Nintendo: z. B. „SNSP-MW-NOE“ (unten auf dem Modul oder der Verpackung). PlayStation: z. B. „SLES-12345“ auf dem Rücken der Hülle. '
      + 'Gib sie im Formular unter „Modellnummer“ ein – ZockerDB erkennt daraus die Region. Ohne Nummer helfen die Sprachen.',
    antworten: [
      { text: 'Ja – ich trage sie gleich unter „Modellnummer“ ein', ende: 'nummer' },
      { text: 'Nein, weiter über die Sprache', weiter: 'sprache_alt' },
    ],
  },
};

/** Erste Frage je Artikeltyp (Spiele über das Alterskennzeichen, Geräte über den Stecker). */
export const ersteFrage = (typ) => (['konsole', 'zubehoer'].includes(typ) ? 'geraet' : 'spiel');

/** Frage zur Kennung (oder null). */
export const frageVon = (id) => FRAGEN[id] ?? null;

/** Alle Fragen (für Tests und Doku). */
export const ALLE_FRAGEN = FRAGEN;
