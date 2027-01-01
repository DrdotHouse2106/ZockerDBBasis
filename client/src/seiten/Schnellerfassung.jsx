// Schnellerfassung: ganze Sammlung per Barcode erfassen – Kamera bleibt offen. Eindeutige Treffer kommen sofort in die Sammlung,
// sonst kurz Spiel und Konsole wählen, dann der nächste Scan. Zustände, Fotos, Druckcode usw. ergänzt man später.
import { useState } from 'react';
import { api } from '../api.js';
import Layout from '../komponenten/Layout.jsx';
import BarcodeScanner from '../komponenten/BarcodeScanner.jsx';
import Cover from '../komponenten/Cover.jsx';
import { usePlattformen } from '../plattformen.js';
import { useHinweis } from '../komponenten/Hinweise.jsx';

/** Plattform eindeutig? Aus dem Barcode (z. B. „PS3“) oder weil der Eintrag nur eine Plattform hat. */
function plattformVon(eintrag, ergebnis) {
  if (ergebnis.plattform_id) return { plattform_id: ergebnis.plattform_id };
  if (eintrag.plattformen?.length === 1) return { plattform: eintrag.plattformen[0] };
  return null;
}

async function anlegen(eintrag, plattform, code) {
  return api.artikelAnlegen({ typ: eintrag.typ, titel: eintrag.titel, katalog_id: eintrag.id, barcode: code, ...plattform },
    { beschreibung: `Schnellerfassung: ${eintrag.titel}` });
}

export default function Schnellerfassung({ route }) {
  const zeigeHinweis = useHinweis();
  const [scannen, setScannen] = useState(true);
  const [erfasst, setErfasst] = useState([]); // [{ id, titel, plattform, code, cover }]
  const [spaeter, setSpaeter] = useState([]); // Barcodes ohne Zuordnung: [{ code, titel? }]
  const [frage, setFrage] = useState(null); // { code, ergebnis }
  const [sucht, setSucht] = useState(false);
  const [meldung, setMeldung] = useState(null);

  const merke = (artikel, eintrag, code) => {
    setErfasst((l) => [{ id: artikel.id, titel: eintrag.titel, typ: eintrag.typ, katalog_id: eintrag.id, plattform_id: artikel.plattform_id ?? null,
      plattform: artikel.plattform ?? '', code, cover: artikel.bild_url ?? eintrag.cover_url }, ...l]);
    setMeldung({ art: 'ok', text: `✓ ${eintrag.titel}${artikel.plattform ? ` (${artikel.plattform})` : ''}` });
  };

  async function erkannt(code) {
    // In dieser Runde schon erfasst: nicht doppelt anlegen (die Kamera sieht dieselbe Hülle oft mehrmals)
    if (erfasst.some((e) => e.code === code)) { setMeldung({ art: 'info', text: 'Schon erfasst – zweites Exemplar? Unten mit „+1“.' }); return; }
    setSucht(true);
    try {
      const r = await api.katalogBarcode(code);
      // Barcode-Dienst überlastet: nicht als unbekannt behandeln, sondern merken und weiter scannen
      if (r.fehler && !r.treffer.length) {
        setSpaeter((l) => (l.some((s) => s.code === code) ? l : [...l, { code }]));
        setMeldung({ art: 'fehler', text: `${r.fehler} Für später gemerkt.` });
        return;
      }
      // eBay-Titel stammen von Verkäufern: immer bestätigen lassen
      const eindeutig = r.treffer.length === 1 && r.quelle !== 'ebay' ? r.treffer[0] : null;
      const plattform = eindeutig ? plattformVon(eindeutig, r) : null;
      if (eindeutig && plattform) merke(await anlegen(eindeutig, plattform, code), eindeutig, code);
      else setFrage({ code, ergebnis: r });
    } catch (e) {
      setMeldung({ art: 'fehler', text: e.message });
    } finally { setSucht(false); }
  }

  const nochmal = async (e) => {
    try {
      const a = await api.artikelAnlegen({ typ: e.typ, titel: e.titel, barcode: e.code, katalog_id: e.katalog_id, ...(e.plattform_id ? { plattform_id: e.plattform_id } : {}) });
      setErfasst((l) => [{ ...e, id: a.id }, ...l]);
      zeigeHinweis(`Zweites Exemplar von „${e.titel}“ erfasst.`);
    } catch (f) { zeigeHinweis(f.message, 'fehler'); }
  };
  const rueckgaengig = async (e) => {
    try { await api.artikelLoeschen(e.id); setErfasst((l) => l.filter((x) => x.id !== e.id)); setMeldung({ art: 'info', text: `„${e.titel}“ wieder entfernt.` }); } catch (f) { zeigeHinweis(f.message, 'fehler'); }
  };

  const status = (
    <div className="space-y-2 pb-2 text-white" data-testid="schnell-status">
      {meldung && <p className={`rounded-lg px-3 py-2 text-sm ${meldung.art === 'ok' ? 'bg-erfolg/30' : meldung.art === 'fehler' ? 'bg-gefahr/30' : 'bg-white/10'}`} role="status">{meldung.text}</p>}
      {sucht && <p className="text-sm text-white/70">Wird gesucht …</p>}
      <div className="flex items-center justify-between gap-2 text-sm">
        <span><strong data-testid="schnell-anzahl">{erfasst.length}</strong> erfasst{spaeter.length > 0 && ` · ${spaeter.length} für später`}</span>
        {erfasst[0] && <button type="button" className="rounded-full bg-white/10 px-3 py-1 text-xs" onClick={() => rueckgaengig(erfasst[0])}>Letzten rückgängig</button>}
        <button type="button" className="knopf-primaer px-4 py-1.5 text-sm" onClick={() => setScannen(false)}>Fertig</button>
      </div>
    </div>
  );

  return (
    <Layout route={route} titel="Schnellerfassung" zurueck="/neu">
      <div className="mx-auto max-w-3xl space-y-4 pb-8">
        <section className="karte space-y-2 p-4 text-sm">
          <p className="font-semibold">Ganze Sammlung scannen</p>
          <p className="text-leise">Barcode für Barcode: Eindeutige Treffer landen sofort in deiner Sammlung, sonst wählst du kurz Spiel und Konsole. Zustand, Fotos, Druckcode und Region ergänzt du später in Ruhe.</p>
          {!scannen && <button type="button" className="knopf-primaer" onClick={() => setScannen(true)}>Weiter scannen</button>}
        </section>

        {erfasst.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-semibold">Erfasst ({erfasst.length})</h2>
            <ul className="karte divide-y divide-rand text-sm" data-testid="schnell-liste">
              {erfasst.map((e) => (
                <li key={e.id} className="flex items-center gap-3 p-2">
                  <Cover url={e.cover} typ="spiel" alt="" className="aspect-[3/4] w-8 shrink-0 rounded" />
                  <a href={`#/artikel/${e.id}`} className="min-w-0 flex-1 truncate hover:underline">{e.titel}{e.plattform && <span className="text-leise"> · {e.plattform}</span>}</a>
                  <button type="button" className="text-xs underline" onClick={() => nochmal(e)} title="Noch ein Exemplar davon">+1</button>
                  <button type="button" className="text-xs text-leise underline" onClick={() => rueckgaengig(e)}>Entfernen</button>
                </li>
              ))}
            </ul>
            <p className="text-sm">Jetzt nach und nach vervollständigen: <a className="text-akzent-hell underline" href="#/sammlung?zustand_fehlt=1">Einträge ohne Zustand</a> · Fotos ergänzt du auf der Seite jedes Eintrags.</p>
          </section>
        )}

        {spaeter.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-semibold">Für später ({spaeter.length})</h2>
            <ul className="karte divide-y divide-rand text-sm" data-testid="schnell-spaeter">
              {spaeter.map((s) => (
                <li key={s.code} className="flex items-center justify-between gap-2 p-2">
                  <span className="font-mono">{s.code}{s.titel && <span className="font-sans text-leise"> · {s.titel}</span>}</span>
                  <a className="text-xs text-akzent-hell underline" href={`#/neu?barcode=${s.code}`} onClick={() => setSpaeter((l) => l.filter((x) => x.code !== s.code))}>Zuordnen</a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {scannen && (
        <BarcodeScanner dauerhaft pausiert={Boolean(frage) || sucht} titel="Schnellerfassung" onErkannt={erkannt} onSchliessen={() => setScannen(false)}>
          {status}
        </BarcodeScanner>
      )}
      {frage && (
        <Auswahl frage={frage}
          onFertig={(artikel, eintrag) => { merke(artikel, eintrag, frage.code); setFrage(null); }}
          onSpaeter={() => { setSpaeter((l) => [...l, { code: frage.code, titel: frage.ergebnis.produktname ?? frage.ergebnis.suchbegriff }]); setMeldung({ art: 'info', text: 'Für später gemerkt.' }); setFrage(null); }} />
      )}
    </Layout>
  );
}

/** Nicht eindeutig: Spiel und Konsole wählen (oder suchen), dann gleich weiter scannen. */
function Auswahl({ frage, onFertig, onSpaeter }) {
  const alle = usePlattformen();
  const [treffer, setTreffer] = useState(frage.ergebnis.treffer);
  const [eintrag, setEintrag] = useState(treffer.length === 1 ? treffer[0] : null);
  const [plattform, setPlattform] = useState(frage.ergebnis.plattform_id ? String(frage.ergebnis.plattform_id) : '');
  const [suche, setSuche] = useState(treffer.length ? '' : (frage.ergebnis.suchbegriff ?? ''));
  const [fehler, setFehler] = useState(null);
  const [laeuft, setLaeuft] = useState(false);
  // Konsolen des gewählten Spiels zuerst; gibt es keine, alle
  const passende = eintrag?.plattformen?.length ? alle.filter((p) => eintrag.plattformen.includes(p.name)) : alle;

  async function suchen(e) {
    e.preventDefault();
    if (suche.trim().length < 2) return;
    try {
      const r = await api.katalogSuche(suche.trim(), null, undefined, { online: true });
      setTreffer([...r.lokal, ...r.online].slice(0, 12));
      setEintrag(null);
    } catch (f) { setFehler(f.message); }
  }
  async function hinzufuegen() {
    setLaeuft(true);
    try {
      const p = alle.find((x) => String(x.id) === plattform);
      onFertig(await anlegen(eintrag, p ? { plattform_id: p.id } : {}, frage.code), eintrag);
    } catch (f) { setFehler(f.message); setLaeuft(false); }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Spiel und Konsole wählen">
      <div className="karte max-h-[85vh] w-full max-w-lg space-y-3 overflow-y-auto p-4">
        <p className="font-semibold">Welches Spiel ist es?</p>
        <p className="text-xs text-leise">Barcode {frage.code}{frage.ergebnis.produktname ? ` · „${frage.ergebnis.produktname}“` : ''}</p>
        <form onSubmit={suchen} className="flex gap-2">
          <input className="eingabe flex-1" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Titel suchen …" aria-label="Titel suchen" />
          <button type="submit" className="knopf-sekundaer">Suchen</button>
        </form>
        {treffer.length > 0 ? (
          <ul className="space-y-1" data-testid="schnell-treffer">
            {treffer.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => { setEintrag(t); if (t.plattformen?.length === 1) setPlattform(String(alle.find((p) => p.name === t.plattformen[0])?.id ?? '')); }}
                  className={`flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm ${eintrag?.id === t.id ? 'bg-akzent/20 ring-1 ring-akzent' : 'hover:bg-karte-hover'}`}>
                  <Cover url={t.cover_url} typ={t.typ} alt="" className="aspect-[3/4] w-8 shrink-0 rounded" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{t.titel}</span>
                    <span className="block truncate text-xs text-leise">{[t.erscheinungsjahr, (t.plattformen ?? []).join(', ')].filter(Boolean).join(' · ')}</span></span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-leise">Kein Treffer zu diesem Barcode – such den Titel.</p>}
        {eintrag && (
          <label className="block text-sm">
            <span className="beschriftung">Konsole</span>
            <select className="eingabe" value={plattform} onChange={(e) => setPlattform(e.target.value)} aria-label="Konsole">
              <option value="">– Konsole wählen –</option>
              {passende.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {fehler && <p className="text-sm text-gefahr" role="alert">{fehler}</p>}
        <div className="flex gap-2">
          <button type="button" className="knopf-sekundaer flex-1" onClick={onSpaeter}>Später</button>
          <button type="button" className="knopf-primaer flex-[2] justify-center" disabled={!eintrag || !plattform || laeuft} onClick={hinzufuegen}>Hinzufügen & weiter</button>
        </div>
      </div>
    </div>
  );
}
