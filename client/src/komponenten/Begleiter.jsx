// Begleitetes Hinzufügen: zeigt das Artikelformular Feld für Feld statt als lange Liste – mit einer Erklärung, was hinein gehört
// und wie man es herausfindet. Das Formular selbst bleibt dasselbe; hier wird nur ein- und ausgeblendet:
// - Schritt = ein Feld eines Abschnitts (Element mit Beschriftung `.beschriftung`); was danach ohne eigene Beschriftung folgt
//   (Hinweise, „Nur digital?“, aufklappbare Zusätze), gehört zum Schritt davor.
// - Abschnitte tragen `data-abschnitt`, einzelne Blöcke außerhalb (Foto oben, Katalogeintrag) `data-schritt="Titel"`.
import { useLayoutEffect, useRef, useState } from 'react';

/** Erklärungen je Feld (Anfang der Beschriftung, klein geschrieben) – was gehört hinein, wie findet man es heraus? */
const HILFE = [
  ['foto', 'Oben siehst du das Cover aus dem Katalog. Mit einem eigenen Foto zeigst du dein Exemplar – optional, du kannst es auch später ergänzen.'],
  ['artikeltyp', 'Was trägst du ein? Ein Spiel, eine Konsole, Zubehör (Controller, Kabel, Speicherkarten …) oder Merch (Figuren, Bücher, Soundtracks).'],
  ['titel', 'Der Name, wie er auf der Verpackung steht. Kommt der Eintrag aus dem Katalog, ist er schon ausgefüllt.'],
  ['kategorie', 'Welche Art Merch ist es? Danach richten sich Zustand, Verpackung und Wertermittlung.'],
  ['gehört zu', 'Optional: Zu welchem Spiel gehört der Artikel? Dann erscheint er auch auf der Spieleseite.'],
  ['plattform', 'Für welches System ist dein Exemplar? Bei Spielen für mehrere Systeme genau das, das du in der Hand hast – steht meist oben auf der Hülle oder auf dem Modul.'],
  ['variante', 'Gibt es dein Spiel oder Gerät in mehreren Fassungen (Revision, Farbe, Bundle), wähle die passende. Unsicher? Lass es leer.'],
  ['fassung', 'Neuauflagen wie „Platinum“, „Player’s Choice“ oder „Nintendo Selects“ erkennst du am farbigen Rand oder Schriftzug auf dem Cover. Normale Erstauflage: leer lassen.'],
  ['region', 'Für welches Land wurde dein Exemplar verkauft? Tipp auf „🧭 Region herausfinden“ – ein paar Fragen zu Alterskennzeichen und Sprache führen dich zur richtigen PAL-Fassung.'],
  ['zustand', 'Wie gut ist dieser Teil erhalten? „Wie neu“ = keine Gebrauchsspuren, „Sehr gut“ = kaum sichtbare Spuren, „Gut“ = normale Spuren, „Akzeptabel“ = deutliche Mängel. Kratzer auf der Disc, Etikett, Ecken und Knicke zählen.'],
  ['verpackung', 'Ist die Originalverpackung dabei – und ungeöffnet oder geöffnet?'],
  ['vollständigkeit', 'Was gehört zu deinem Exemplar? „CIB“ (Complete in Box) = Spiel mit Hülle/Karton und Anleitung, „lose“ = nur Modul oder Disc.'],
  ['welche beilagen', 'Optional: Was genau liegt bei – Anleitung, Poster, Karte, Registrierkarte?'],
  ['farbe', 'Sonderfarben (z. B. „Atomic Purple“) beeinflussen den Wert. Bei der Standardfarbe leer lassen.'],
  ['edition', 'Besondere Ausgaben wie „Collector’s Edition“ oder „Day One Edition“. Normale Ausgabe: leer lassen.'],
  ['nummer', 'Die Nummer der Figur, z. B. bei Funko „#123“ auf der Box.'],
  ['modellnummer', 'Spiele: die Produktnummer, z. B. „SNSP-MW-NOE“ (Nintendo) oder „SLES-12345“ (PlayStation) – unten auf dem Modul, auf dem Rücken oder der Rückseite. Geräte: die Modellnummer auf dem Typenschild unten.'],
  ['drucknummer', 'Kleine Nummer am Rand des Cover-Einlegers. Hilft, Druckauflagen zu unterscheiden – optional.'],
  ['seriennummer', 'Steht auf dem Typenschild des Geräts (Unterseite). Bei OVP oft auch als Aufkleber auf dem Karton.'],
  ['lagerort', 'Wo steht das Exemplar? Ort, Regal und Fach – so findest du es später schnell wieder.'],
  ['herkunft', 'Wie kam das Exemplar zu dir: gekauft, geschenkt, getauscht oder als Teil eines Konvoluts?'],
  ['konvolut', 'Mehrere Artikel zusammen für einen Gesamtpreis gekauft? Wähle das Konvolut – der Preis wird anteilig verteilt.'],
  ['kaufpreis', 'Was hast du je Stück bezahlt? Optional – nur du siehst ihn, er dient der Wertentwicklung deiner Sammlung.'],
  ['kaufdatum', 'Wann hast du es gekauft? Auch ungefähr (nur Jahr) geht.'],
  ['gekauft bei', 'Wo? Z. B. Flohmarkt, Kleinanzeigen, eBay oder ein Laden.'],
  ['marktwert', 'Deine eigene Schätzung des heutigen Werts. Leer lassen – dann schätzt ZockerDB aus Marktpreisen.'],
  ['barcode', 'Die Strichcode-Nummer (EAN) auf der Rückseite. Mit dem Kamera-Knopf daneben scannst du sie.'],
  ['zweiter barcode', 'Ein weiterer Strichcode auf derselben Hülle, z. B. ein Aufkleber über dem aufgedruckten. Ein Scan findet das Spiel dann über beide.'],
  ['anzahl', 'Wie viele gleiche Exemplare hast du?'],
  ['eigene notizen', 'Alles, was du dir merken willst – nur du siehst es.'],
  ['katalogeintrag', 'Dein Eintrag ist noch nicht im Katalog. Lass ihn privat oder schlag ihn für alle vor.'],
];
const hilfeFuer = (titel) => HILFE.find(([anfang]) => titel.toLowerCase().replace(/^[^\p{L}]+/u, '').startsWith(anfang))?.[1] ?? null;

/** Schritte aus dem Formular lesen (Reihenfolge wie auf der Seite). */
function schritteIn(form) {
  const schritte = [];
  for (const el of form.children) {
    if (el.dataset.schritt !== undefined) schritte.push({ titel: el.dataset.schritt, teile: [el], gruppe: null });
    else if (el.dataset.abschnitt !== undefined) {
      let aktuell = null;
      for (const kind of el.children) {
        if (kind.tagName === 'LEGEND') continue;
        const beschriftung = kind.querySelector(':scope > .beschriftung');
        if (beschriftung || !aktuell) {
          aktuell = { titel: (beschriftung?.textContent || el.dataset.abschnitt).replace(/\s*\*$/, '').trim(), teile: [kind], gruppe: el };
          schritte.push(aktuell);
        } else aktuell.teile.push(kind);
      }
    }
  }
  return schritte;
}

/** Leiste über dem Formular: Fortschritt, Erklärung, Zurück/Weiter. `aktiv` = false zeigt alles wie gewohnt. */
export default function Begleiter({ formRef, aktiv, onAlleZeigen }) {
  const [index, setIndex] = useState(0);
  const [stand, setStand] = useState({ anzahl: 0, titel: '' });
  const [, setNochmal] = useState(0);
  const vorher = useRef(-1);
  const alarmVorher = useRef(-1);

  // Nach jedem Rendern ein-/ausblenden: Felder kommen und gehen (z. B. je nach Artikeltyp)
  useLayoutEffect(() => {
    const form = formRef.current;
    // Beim ersten Anzeigen hängt React den Verweis aufs Formular erst nach diesem Effekt an – dann gleich noch einmal
    if (!form) {
      const id = requestAnimationFrame(() => setNochmal((n) => n + 1));
      return () => cancelAnimationFrame(id);
    }
    const schritte = schritteIn(form);
    // Fehlermeldung nach dem Speichern (z. B. Titel fehlt): zum ersten Schritt mit Fehler springen
    const alarm = schritte.findIndex((s) => s.teile.some((t) => t.querySelector('[role="alert"]')));
    const sprung = aktiv && alarm >= 0 && alarm !== alarmVorher.current;
    alarmVorher.current = alarm;
    const i = sprung ? alarm : Math.min(index, Math.max(0, schritte.length - 1));
    schritte.forEach((s, n) => s.teile.forEach((t) => { t.hidden = aktiv && n !== i; }));
    for (const gruppe of form.querySelectorAll(':scope > [data-abschnitt]')) {
      gruppe.hidden = aktiv && !schritte.some((s, n) => s.gruppe === gruppe && n === i);
    }
    const titel = schritte[i]?.titel ?? '';
    if (stand.anzahl !== schritte.length || stand.titel !== titel) setStand({ anzahl: schritte.length, titel });
    if (i !== index) setIndex(i);
    // Neuer Schritt: erstes Eingabefeld darin fokussieren (nicht beim ersten Anzeigen – dort öffnet sonst die Tastatur)
    if (aktiv && vorher.current !== -1 && vorher.current !== i) {
      schritte[i]?.teile[0]?.querySelector('input:not([type=hidden]), select, textarea')?.focus({ preventScroll: true });
    }
    vorher.current = i;
  });

  if (!aktiv || !stand.anzahl) return null;
  const hilfe = hilfeFuer(stand.titel);
  const letzter = index >= stand.anzahl - 1;
  const gehe = (n) => { setIndex(n); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  return (
    <div className="karte space-y-2 border-akzent/50 p-3" data-begleiter data-testid="begleiter">
      <div className="flex items-center justify-between gap-2 text-xs text-leise">
        <span>Schritt {index + 1} von {stand.anzahl}</span>
        <button type="button" className="underline" onClick={onAlleZeigen}>Alle Felder auf einmal zeigen</button>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-karte-hover" aria-hidden="true">
        <div className="h-full bg-akzent transition-all" style={{ width: `${((index + 1) / stand.anzahl) * 100}%` }} />
      </div>
      <p className="font-semibold" data-testid="begleiter-titel">{stand.titel}</p>
      {hilfe && <p className="text-sm text-leise">{hilfe}</p>}
      <div className="flex gap-2">
        <button type="button" className="knopf-sekundaer flex-1" disabled={index === 0} onClick={() => gehe(index - 1)}>← Zurück</button>
        {letzter
          ? <p className="flex-[2] self-center text-center text-sm">Fertig – jetzt unten auf <strong>Hinzufügen</strong> tippen.</p>
          : <button type="button" className="knopf-primaer flex-[2] justify-center" onClick={() => gehe(index + 1)}>Weiter →</button>}
      </div>
    </div>
  );
}
