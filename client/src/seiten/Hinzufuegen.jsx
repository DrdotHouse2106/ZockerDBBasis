import { useEffect, useRef, useState } from 'react';
import { ARTIKELTYPEN } from '../../../shared/konstanten.js';
import { api } from '../api.js';
import { navigiere } from '../router.js';
import Layout from '../komponenten/Layout.jsx';
import { useSitzung } from '../sitzung.js';
import { useTour, TourAngebot } from '../tour.jsx';
import BarcodeScanner from '../komponenten/BarcodeScanner.jsx';
import Cover from '../komponenten/Cover.jsx';
import Symbol from '../komponenten/Symbole.jsx';
import StatusAbzeichen from '../komponenten/StatusAbzeichen.jsx';
import { MODUL, Andockpunkt } from '../erweiterungen.jsx';
import { gueltigerBarcode } from '../../../shared/barcode.js';
import TitelVorschlag from '../komponenten/TitelVorschlag.jsx';
import PlattformVorschlag from '../komponenten/PlattformVorschlag.jsx';
import { useHinweis } from '../komponenten/Hinweise.jsx';
import { istApp } from '../zugang.js';

/** Sieht die Eingabe wie eine Produkt- oder Modellnummer aus (z. B. „BLES-00909“, „SLES 52345“)? Wie im Server ohne Trennzeichen. */
const wieProduktnummer = (text) => {
  const n = String(text ?? '').toUpperCase().replace(/[\s.\-_/]/g, '');
  return /^[A-Z0-9]{5,20}$/.test(n) && /[A-Z]{2}/.test(n) && /\d{3}/.test(n);
};

export default function Hinzufuegen({ route }) {
  const p = route.parameter;
  const aktuell = useRef(p); // für verzögerte Aufrufe: nie mit veralteten Parametern navigieren
  aktuell.current = p;
  const { status } = useSitzung();
  const tourAktiv = Boolean(useTour().aktiv);
  const typ = p.typ ?? 'spiel';
  const [suchtext, setSuchtext] = useState(p.q ?? '');
  const [ergebnis, setErgebnis] = useState(null);
  const [sucht, setSucht] = useState(false);
  const [laedtMehr, setLaedtMehr] = useState(false);
  const [vorschlagOffen, setVorschlagOffen] = useState(false);
  const [plattformOffen, setPlattformOffen] = useState(false);
  const zeigeHinweis = useHinweis();
  // Wer nimmt Vorschläge auf? Das eigene Moderationsteam (zockerdb.de) oder – selbst gehostet – zockerdb.de
  const vorschlagZiel = MODUL.moderation ? 'Das Moderationsteam' : status?.zentrale ? 'zockerdb.de' : null;
  const [barcodeErgebnis, setBarcodeErgebnis] = useState(null);
  const [barcodeFehler, setBarcodeFehler] = useState(null);

  const setzeParameter = (aenderung) => navigiere('/neu', { ...p, ...aenderung });
  // Unbekannter Barcode: Suchfeld und Treffer direkt in der Barcode-Karte – kein Blick zurück nach oben
  const inlineSuche = Boolean(p.barcode && barcodeErgebnis && barcodeErgebnis.quelle !== 'lokal');

  // Titelsuche (verzögert)
  useEffect(() => {
    const text = suchtext.trim();
    // Getipptes in die Adresse übernehmen: „Zurück“ von einem angesehenen Treffer bringt es wieder. Nur beim Tippen, sonst spränge die Seite nach oben
    const merken = () => {
      const jetzt = aktuell.current;
      if (text !== (jetzt.q ?? '') && document.activeElement?.tagName === 'INPUT') navigiere('/neu', { ...jetzt, q: text }, { ersetzen: true });
    };
    if (text.length < 2) {
      setErgebnis(null);
      const t = setTimeout(merken, 400);
      return () => clearTimeout(t);
    }
    // Eingetippte EAN/UPC: wie ein Scan als Barcode suchen (wird dabei gelernt) statt als Titel
    const code = gueltigerBarcode(text);
    if (code) {
      setSuchtext('');
      setErgebnis(null);
      navigiere('/neu', { ...p, q: undefined, barcode: code });
      return undefined;
    }
    const abbruch = new AbortController();
    const t = setTimeout(() => {
      merken();
      setSucht(true);
      api.katalogSuche(text, typ, abbruch.signal)
        .then(setErgebnis)
        .catch((e) => { if (e.name !== 'AbortError') setErgebnis({ lokal: [], online: [], fehler: e.message }); })
        .finally(() => setSucht(false));
    }, 400);
    return () => { clearTimeout(t); abbruch.abort(); };
  }, [suchtext, typ]);

  // Weitere Treffer bei IGDB nachladen (erst auf Wunsch, seitenweise – spart API-Anfragen)
  const weitereLaden = async () => {
    if (!ergebnis) return;
    setLaedtMehr(true);
    try {
      const naechste = await api.katalogSuche(suchtext.trim(), typ, undefined, { online: true, seite: (ergebnis.seite ?? -1) + 1 });
      setErgebnis((alt) => {
        const bekannt = new Set([...alt.lokal, ...alt.online].map((e) => e.id));
        return {
          ...alt,
          online: [...alt.online, ...naechste.online.filter((e) => !bekannt.has(e.id))],
          fehler: naechste.fehler,
          mehrOnline: naechste.mehrOnline,
          seite: naechste.seite,
        };
      });
    } catch (e) {
      setErgebnis((alt) => ({ ...alt, fehler: e.message, mehrOnline: false }));
    } finally {
      setLaedtMehr(false);
    }
  };

  // Barcode-Suche
  useEffect(() => {
    if (!p.barcode) {
      setBarcodeErgebnis(null);
      return undefined;
    }
    setBarcodeErgebnis(null);
    setBarcodeFehler(null);
    setSuchtext(p.q ?? '');
    let uhr = null;
    let beendet = false;
    const frage = (versuche) => api.katalogBarcode(p.barcode).then((r) => {
      if (beendet) return;
      // Barcode-Dienst überlastet: von selbst noch einmal versuchen, suchen kann man solange trotzdem
      const erneut = r.warten && versuche > 0;
      setBarcodeErgebnis({ ...r, erneut });
      if (erneut) { uhr = setTimeout(() => frage(versuche - 1), r.warten * 1000); return; }
      // Nichts Passendes zum Produktnamen gefunden: Begriff zum Nachbessern ins Suchfeld (z. B. „Edition“ streichen)
      if (r.quelle !== 'lokal' && !r.treffer.length && r.suchbegriff && !gueltigerBarcode(r.suchbegriff)) setSuchtext((alt) => alt || r.suchbegriff);
    }).catch((e) => { if (!beendet) setBarcodeFehler(e.message); });
    frage(3);
    return () => { beendet = true; clearTimeout(uhr); };
  }, [p.barcode]);

  const waehle = (eintrag) => {
    // Gibt es schon ein eigenes Exemplar mit diesem Barcode zum selben Spiel: dessen Ausgabe (Variante, Fassung, Region) vorauswählen,
    // sonst die zum Barcode gelernte (Region und Variante auch von anderen Sammlern)
    const vorher = p.barcode ? (barcodeErgebnis?.vorhandeneArtikel?.find((a) => a.katalog_id === eintrag.id) ?? barcodeErgebnis?.ausgaben?.[eintrag.id]) : null;
    navigiere('/neu/formular', {
      katalog: eintrag.id, typ: eintrag.typ, barcode: p.barcode, konvolut: p.konvolut,
      // Plattform aus dem Barcode (z. B. „PS3“) übernehmen
      plattform_id: vorher?.plattform_id ?? (p.barcode && barcodeErgebnis?.plattform_id ? barcodeErgebnis.plattform_id : undefined),
      variante: vorher?.variante_id ?? undefined,
      edition: !vorher?.variante_id && vorher?.edition ? vorher.edition : undefined,
      region: vorher?.region || undefined,
    });
  };
  const eigenerEintrag = () => navigiere('/neu/formular', {
    typ, barcode: p.barcode, titel: suchtext.trim() || barcodeErgebnis?.suchbegriff, konvolut: p.konvolut,
  });
  // Konvolut erfassen: Name anzeigen, damit klar ist, wohin die Artikel kommen
  const [konvolut, setKonvolut] = useState(null);
  useEffect(() => { if (p.konvolut) api.konvolut(p.konvolut).then(setKonvolut).catch(() => setKonvolut(null)); else setKonvolut(null); }, [p.konvolut]);

  const suchergebnisse = (
    <>
      {sucht && <p className="text-sm text-leise">Suche läuft …</p>}
      {ergebnis?.fehler && <p className="rounded-xl bg-gefahr/10 p-3 text-sm text-gefahr" role="alert">{ergebnis.fehler}</p>}
      {ergebnis && (
        <>
          {ergebnis.lokal.length > 0 && <Trefferliste titel={MODUL.katalogTrefferTitel ?? 'Aus deinem Katalog'} eintraege={ergebnis.lokal} onWaehle={waehle} />}
          {ergebnis.online.length > 0 && <Trefferliste titel="Online gefunden (IGDB)" eintraege={ergebnis.online} onWaehle={waehle} />}
          {!sucht && !ergebnis.lokal.length && !ergebnis.online.length && !ergebnis.fehler && (
            <p className="text-sm text-leise">
              Keine Treffer für „{suchtext.trim()}“.
              {wieProduktnummer(suchtext) && (
                <span className="block pt-1" data-testid="nummer-hinweis">
                  Produktnummern vom Rücken (z. B. BLES-00909) findet die Suche, sobald sie bei einer Variante oder an einem deiner Exemplare als
                  Modellnummer hinterlegt sind. Such diesmal nach dem Titel und trag die Nummer beim Erfassen unter „Modellnummer“ ein – dann findet sie beim nächsten Mal jeder.
                </span>
              )}
            </p>
          )}
          {!sucht && ergebnis.mehrOnline && (
            <button type="button" className="knopf-sekundaer self-start" onClick={weitereLaden} disabled={laedtMehr}>
              <Symbol name="suche" className="size-4" />
              {laedtMehr ? 'Lädt …' : 'Weitere Ergebnisse bei IGDB laden'}
            </button>
          )}
        </>
      )}
    </>
  );

  return (
    <Layout route={route} titel={p.scan === '1' ? 'Barcode scannen' : 'Artikel hinzufügen'}>
      <div className="mx-auto max-w-3xl space-y-4">
        <TourAngebot tour="hinzufuegen" />
        {konvolut && (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-akzent/50 bg-akzent/10 p-3 text-sm" role="status">
            <span>Du erfasst Artikel für das Konvolut <strong>{konvolut.name}</strong> ({konvolut.artikel.length} bisher).</span>
            <a href={`#/konvolut/${konvolut.id}`} className="underline">Fertig – zum Konvolut</a>
          </p>
        )}
        {/* Mit Zusatzmodul (eigene Startseite) hat das Scannen keinen eigenen Tab mehr – dafür dieser große Knopf */}
        {MODUL.startseite && (
          <button type="button" onClick={() => setzeParameter({ scan: '1' })} className="knopf-primaer w-full py-3 text-base" data-tour="neu-scan">
            <Symbol name="scan" className="size-5" />Barcode scannen
          </button>
        )}
        <Andockpunkt name="neu.scan" />
        {/* Viele Spiele auf einmal: Kamera bleibt offen, eindeutige Treffer kommen sofort in die Sammlung */}
        {!konvolut && (
          <a href="#/neu/schnell" className="karte flex items-center gap-3 p-3 text-sm hover:bg-karte-hover" data-tour="neu-schnell" data-testid="neu-schnell">
            <span className="text-2xl" aria-hidden="true">📦</span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">Ganze Sammlung scannen (Schnellerfassung)</span>
              <span className="block text-xs text-leise">Barcode für Barcode, ohne Formular – Zustand, Fotos und Druckcode ergänzt du später.</span></span>
            <Symbol name="weiter" className="size-5 text-leise" />
          </a>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Artikeltyp" data-tour="neu-typ">
          {ARTIKELTYPEN.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={typ === t.value}
              onClick={() => setzeParameter({ typ: t.value })}
              title={t.beschreibung}
              className={`${typ === t.value ? 'chip-aktiv' : 'chip'} justify-center rounded-xl py-2.5`}
            >
              <Symbol name={t.value} className="size-4" />
              {t.label}
            </button>
          ))}
        </div>

        {!inlineSuche && <div className="flex gap-2">
          <label className="relative flex-1" data-tour="neu-suche">
            <span className="sr-only">Titel suchen</span>
            <Symbol name="suche" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-leise" />
            <input
              type="search"
              value={suchtext}
              onChange={(e) => setSuchtext(e.target.value)}
              placeholder={typ === 'spiel' ? 'Titel, EAN oder Produktnummer suchen …' : typ === 'konsole' ? 'Konsole suchen, z. B. „PlayStation“' : typ === 'merch' ? 'Merch suchen, z. B. „Funko Pop Link“' : 'Zubehör suchen …'}
              className="eingabe pl-10"
              // In der Tour nicht: die iOS-Tastatur verdeckt sonst die Erklärung (und verstellt beim Seitenwechsel die Ansicht).
              // In der App nicht: die Tastatur soll nicht sofort das halbe Bild verdecken.
              autoFocus={p.scan !== '1' && !tourAktiv && !istApp}
            />
          </label>
          {!MODUL.startseite && (
            <button type="button" onClick={() => setzeParameter({ scan: '1' })} className="knopf-primaer px-3" aria-label="Barcode scannen" data-tour="neu-scan">
              <Symbol name="scan" />
              <span className="hidden sm:inline">Scannen</span>
            </button>
          )}
        </div>}

        {typ === 'merch' && (
          <p className="flex gap-2 rounded-xl border border-rand p-3 text-sm text-leise" data-testid="hinweis-serien">
            <Symbol name="info" className="size-5 shrink-0" />
            <span>Sammelfiguren aus einer Serie (z. B. Monster in my Pocket, Funko Pop!) erfasst du am schnellsten unter{' '}
              <a href="#/serien" className="underline">Figurenserien</a> – mit Nummer, Name und Farbe, ohne den ganzen Seriennamen in den Titel zu schreiben.</span>
          </p>
        )}
        {!status?.igdbKonfiguriert && typ !== 'zubehoer' && typ !== 'merch' && (
          <p className="flex gap-2 rounded-xl border border-rand p-3 text-sm text-leise">
            <Symbol name="info" className="size-5 shrink-0" />
            Die Online-Suche (IGDB) ist nicht eingerichtet. Es werden nur eigene Katalogeinträge durchsucht.
            Hinterlege TWITCH_CLIENT_ID und TWITCH_CLIENT_SECRET in der .env-Datei, um sie zu aktivieren.
          </p>
        )}

        {p.barcode && (
          <section className="karte space-y-3 p-4" aria-live="polite">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold tracking-wide text-leise uppercase">Gescannter Barcode</p>
                <p className="font-mono text-lg">{p.barcode}</p>
              </div>
              <div className="flex gap-2">
                {inlineSuche && (
                  <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={() => setzeParameter({ scan: '1' })} aria-label="Neu scannen">
                    <Symbol name="scan" className="size-4" />
                  </button>
                )}
                <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={() => setzeParameter({ barcode: undefined })}>
                  Verwerfen
                </button>
              </div>
            </div>
            {!barcodeErgebnis && !barcodeFehler && <p className="text-sm text-leise">Barcode wird gesucht …</p>}
            {barcodeFehler && <p className="text-sm text-gefahr" role="alert">{barcodeFehler}</p>}
            {barcodeFehler && !navigator.onLine && (
              <button type="button" className="knopf-primaer" onClick={async () => {
                await api.artikelAnlegen({ typ: 'spiel', titel: `Gescannt (offline): ${p.barcode}`, barcode: p.barcode }, { beschreibung: `Barcode ${p.barcode} gescannt` });
                zeigeHinweis('Offline gemerkt – der Eintrag wird angelegt, sobald du wieder online bist. Titel und Details kannst du danach ergänzen.');
                navigiere('/sammlung');
              }}>Barcode offline merken</button>
            )}
            {barcodeErgebnis && (
              <>
                {barcodeErgebnis.vorhandeneArtikel.length > 0 && (
                  <div className="rounded-xl bg-warnung/10 p-3 text-sm">
                    <p className="font-semibold text-warnung">Dieser Barcode ist bereits in deiner Sammlung:</p>
                    <ul className="mt-1 list-disc pl-5">
                      {barcodeErgebnis.vorhandeneArtikel.map((a) => (
                        <li key={a.id}><a className="underline" href={`#/artikel/${a.id}`}>{a.titel}{a.plattform ? ` (${a.plattform})` : ''}</a></li>
                      ))}
                    </ul>
                  </div>
                )}
                {barcodeErgebnis.produktname ? (
                  <p className="text-sm">
                    Produkt: <strong>{barcodeErgebnis.produktname}</strong>
                    {barcodeErgebnis.quelle && barcodeErgebnis.quelle !== 'lokal' && <span className="text-leise"> (Quelle: {barcodeErgebnis.quelle})</span>}
                  </p>
                ) : null}
                {barcodeErgebnis.plattform && <p className="text-sm">Plattform: <strong>{barcodeErgebnis.plattform}</strong> <span className="text-leise">(aus dem Barcode)</span></p>}
                {barcodeErgebnis.fehler && <p className="text-sm text-gefahr">{barcodeErgebnis.fehler}{barcodeErgebnis.erneut && ' Neuer Versuch läuft gleich von selbst.'}</p>}
                {!inlineSuche && barcodeErgebnis.treffer.length > 0 && (
                  <Trefferliste titel="Passende Einträge" eintraege={barcodeErgebnis.treffer} onWaehle={waehle} />
                )}
                {/* Unbekannter Barcode: die Zuordnung entsteht erst durch die Auswahl – dafür braucht es die Community */}
                {inlineSuche && (
                  <>
                    <p className="text-sm">
                      {!barcodeErgebnis.fehler && <><strong>Diesen Barcode kennen wir noch nicht.</strong>{' '}</>}
                      <span className="text-leise">Such das Spiel und wähle es aus – dann erkennen alle Sammler es beim nächsten Scan. Danke fürs Mithelfen! 🤝</span>
                    </p>
                    <label className="relative block">
                      <span className="sr-only">Spiel suchen und zuordnen</span>
                      <Symbol name="suche" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-akzent-hell" />
                      <input
                        type="search"
                        value={suchtext}
                        onChange={(e) => setSuchtext(e.target.value)}
                        placeholder="Spiel suchen und zuordnen …"
                        className="eingabe border-akzent pl-10 ring-1 ring-akzent/40"
                        autoFocus={!barcodeErgebnis.treffer.length && !tourAktiv && !istApp}
                      />
                    </label>
                    {suchtext.trim().length < 2 && barcodeErgebnis.treffer.length > 0 && (
                      <Trefferliste titel="Passt eins davon?" eintraege={barcodeErgebnis.treffer} onWaehle={waehle} />
                    )}
                    {suchtext.trim().length >= 2 && suchergebnisse}
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-leise">
                      <span>Nicht dabei?</span>
                      <button type="button" className="text-akzent-hell underline" onClick={eigenerEintrag}>Eigenen Eintrag anlegen</button>
                      {vorschlagZiel && !vorschlagOffen && <button type="button" className="text-akzent-hell underline" onClick={() => setVorschlagOffen(true)}>Titel vorschlagen</button>}
                      {vorschlagZiel && !plattformOffen && <button type="button" className="text-akzent-hell underline" onClick={() => setPlattformOffen(true)}>Plattform fehlt?</button>}
                    </p>
                  </>
                )}
              </>
            )}
          </section>
        )}

        {!inlineSuche && suchergebnisse}

        {!inlineSuche && <section className="karte flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center" data-tour="neu-eigen">
          <div className="flex-1">
            <p className="font-semibold">Nicht gefunden?</p>
            <p className="text-sm text-leise">
              Lege einen eigenen Eintrag an – ideal für Hardware, Zubehör, Sondermodelle und seltene deutsche Veröffentlichungen.
              {vorschlagZiel && ' Oder schlage den Titel für den gemeinsamen Katalog vor – auch alte Spiele ohne Barcode.'}
              {vorschlagZiel && ' Der Katalog lebt von der Mithilfe der Community – jeder Vorschlag hilft allen Sammlern.'}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <button type="button" className="knopf-sekundaer" onClick={eigenerEintrag}>
              <Symbol name="stift" className="size-4" />
              Eigenen Eintrag anlegen
            </button>
            {vorschlagZiel && !vorschlagOffen && (
              <button type="button" className="knopf-sekundaer" onClick={() => setVorschlagOffen(true)}>
                <Symbol name="plus" className="size-4" />
                Titel vorschlagen
              </button>
            )}
            {vorschlagZiel && !plattformOffen && (
              <button type="button" className="knopf-sekundaer" onClick={() => setPlattformOffen(true)}>
                <Symbol name="konsole" className="size-4" />
                Plattform fehlt?
              </button>
            )}
          </div>
        </section>}
        {plattformOffen && (
          <section className="karte p-4">
            <PlattformVorschlag zielName={vorschlagZiel} onAbbrechen={() => setPlattformOffen(false)}
              onFertig={(v) => { setPlattformOffen(false); zeigeHinweis(`Danke! „${v.name}“ wird ${v.ziel === 'zockerdb.de' ? 'von zockerdb.de' : 'vom Moderationsteam'} geprüft.`); }} />
          </section>
        )}
        {vorschlagOffen && (
          <TitelVorschlag titel={suchtext.trim()} typ={typ} zielName={vorschlagZiel} onSchliessen={() => setVorschlagOffen(false)} />
        )}
      </div>

      {p.scan === '1' && (
        <BarcodeScanner
          onErkannt={(code) => navigiere('/neu', { ...p, scan: undefined, q: undefined, barcode: code })}
          onSchliessen={() => setzeParameter({ scan: undefined })}
        />
      )}
    </Layout>
  );
}

function Trefferliste({ titel, eintraege, onWaehle }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold tracking-wide text-leise uppercase">{titel}</h2>
      <ul className="karte divide-y divide-rand overflow-hidden">
        {eintraege.map((e) => (
          <li key={e.id}>
            <button type="button" onClick={() => onWaehle(e)} className="flex w-full items-center gap-3 p-3 text-left hover:bg-karte-hover">
              <Cover url={e.cover_url} typ={e.typ} alt="" className="h-16 w-12 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{e.titel}</p>
                <p className="line-clamp-2 text-xs text-leise">
                  {[e.titel_original && `Original: ${e.titel_original}`, e.erscheinungsjahr, e.hersteller, e.plattformen.slice(0, 4).join(', ')].filter(Boolean).join(' · ')}
                </p>
                {e.status && e.status !== 'freigegeben'
                  ? <StatusAbzeichen status={e.status} className="mt-1" />
                  : e.quelle === 'eigen' && <span className="abzeichen mt-1">{MODUL.moderation ? 'Community-Katalog' : 'Eigener Katalog'}</span>}
              </div>
              <Symbol name="weiter" className="size-5 shrink-0 text-leise" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
