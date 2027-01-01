import { useEffect, useState } from 'react';
import { ARTIKELTYPEN, MERCH_KATEGORIEN, REGIONEN, ZUSTAENDE, VOLLSTAENDIGKEITEN, HERKUNFT, BESTAND, SPIELSTATUS } from '../../../shared/konstanten.js';
import { SPRACH_FILTER } from '../../../shared/sprachen.js';
import { api } from '../api.js';
import { navigiere } from '../router.js';
import Layout from '../komponenten/Layout.jsx';
import ArtikelKarte from '../komponenten/ArtikelKarte.jsx';
import { SpendeFrage } from '../komponenten/Zockerdb.jsx';
import Symbol from '../komponenten/Symbole.jsx';
import { Andockpunkt } from '../erweiterungen.jsx';
import { useSitzung } from '../sitzung.js';
import { TourAngebot } from '../tour.jsx';
import Nachzuordnung from '../komponenten/Nachzuordnung.jsx';
import { lagerortText } from '../komponenten/ZusatzFelder.jsx';

const SORTIERUNGEN = [
  { value: 'neueste', label: 'Zuletzt hinzugefügt' },
  { value: 'titel', label: 'Titel (A–Z)' },
  { value: 'plattform', label: 'Plattform' },
  { value: 'preis', label: 'Kaufpreis' },
  { value: 'kaufdatum', label: 'Kaufdatum' },
];

// Gewählte Sortierung auf diesem Gerät merken – sonst springt sie beim nächsten Öffnen der Sammlung (ohne Parameter) zurück
const SORTIERUNG_SCHLUESSEL = 'sammlung-sortierung';
function gemerkteSortierung() {
  try {
    const wert = localStorage.getItem(SORTIERUNG_SCHLUESSEL);
    return SORTIERUNGEN.some((s) => s.value === wert) ? wert : null;
  } catch {
    return null;
  }
}

// Filter (Plattform, Region, Zustand …) auf diesem Gerät merken: Öffnet man die Sammlung ohne eigene Vorgaben (Menü),
// gelten die zuletzt gewählten. Die Ansicht („Exemplare gruppieren“) gilt wie die Sortierung immer, auch bei Links mit Filtern.
const FILTER_SCHLUESSEL = 'sammlung-filter';
const ANSICHT_SCHLUESSEL = 'sammlung-einzeln';
function gemerkt(schluessel) {
  try { return localStorage.getItem(schluessel); } catch { return null; }
}
function merken(schluessel, wert) {
  try { if (wert == null) localStorage.removeItem(schluessel); else localStorage.setItem(schluessel, wert); } catch { /* ohne Speicher nur für diesen Aufruf */ }
}
function gemerkteFilter() {
  try {
    const f = JSON.parse(gemerkt(FILTER_SCHLUESSEL) ?? '{}');
    return f && typeof f === 'object' && !Array.isArray(f) ? Object.fromEntries(Object.entries(f).filter(([, w]) => typeof w === 'string')) : {};
  } catch {
    return {};
  }
}

export default function Sammlung({ route }) {
  const ohneVorgaben = !Object.keys(route.parameter).length;
  const basis = ohneVorgaben ? gemerkteFilter() : route.parameter;
  const sortierung = route.parameter.sortierung ?? gemerkteSortierung() ?? undefined;
  const einzeln = route.parameter.einzeln ?? (gemerkt(ANSICHT_SCHLUESSEL) === '1' ? '1' : undefined);
  const filter = Object.fromEntries(Object.entries({ ...basis, sortierung, einzeln }).filter(([, w]) => w !== undefined && w !== ''));
  const [artikel, setArtikel] = useState(null);
  const [neuLaden, setNeuLaden] = useState(0);
  // Gemerkte Filter stehen nicht in der Adresse: Entfernt man den letzten, bleibt sie „#/sammlung“ – ohne Seitenwechsel, also selbst
  // neu zeichnen (sonst blieb z. B. „Leere Hüllen“ scheinbar hängen)
  const [, neuZeichnen] = useState(0);
  const [fehler, setFehler] = useState(null);
  const [plattformen, setPlattformen] = useState([]);
  const [suchtext, setSuchtext] = useState(filter.q ?? '');
  const [filterOffen, setFilterOffen] = useState(Boolean(filter.region || filter.zustand || filter.vollstaendigkeit || filter.herkunft || filter.ohne_preis || filter.zustand_fehlt || filter.ohne_katalog || filter.spielstatus || filter.sprache));
  const gruppiert = filter.einzeln !== '1';
  const { benutzer } = useSitzung();
  const lagerortFilter = lagerortText(filter);

  const setzeFilter = (aenderung) => {
    const neu = Object.fromEntries(Object.entries({ ...filter, ...aenderung }).filter(([, w]) => w !== undefined && w !== ''));
    // Filter ohne Suchtext, Sortierung und Ansicht merken (die haben eigene Speicherplätze)
    const { q: _q, sortierung: _s, einzeln: _e, ...zuMerken } = neu;
    merken(FILTER_SCHLUESSEL, Object.keys(zuMerken).length ? JSON.stringify(zuMerken) : null);
    if ('einzeln' in aenderung) merken(ANSICHT_SCHLUESSEL, aenderung.einzeln === '1' ? '1' : null);
    navigiere('/sammlung', neu);
    neuZeichnen((n) => n + 1);
  };

  // Suche mit kurzer Verzögerung übernehmen, damit nicht jede Taste eine Anfrage auslöst.
  useEffect(() => {
    if ((filter.q ?? '') === suchtext) return undefined;
    const t = setTimeout(() => setzeFilter({ q: suchtext }), 300);
    return () => clearTimeout(t);
  }, [suchtext]);

  useEffect(() => {
    const abbruch = new AbortController();
    let vomServer = false;
    // App: gespeicherte Sammlung sofort zeigen, der Stand des Servers ersetzt sie, sobald er da ist
    const zwischenstand = (liste) => { if (!vomServer) setArtikel(liste); };
    api.artikelListe(filter, abbruch.signal, { zwischenstand })
      .then((liste) => { vomServer = true; setArtikel(liste); setFehler(null); })
      .catch((e) => { if (e.name !== 'AbortError') setFehler(e.message); });
    return () => abbruch.abort();
  }, [JSON.stringify(filter), neuLaden]);

  const [anzahlen, setAnzahlen] = useState({});
  useEffect(() => {
    api.plattformen().then(setPlattformen).catch(() => {});
    api.artikelAnzahl().then(setAnzahlen).catch(() => {});
  }, []);

  const aktiveFilter = ['region', 'zustand', 'vollstaendigkeit', 'herkunft', 'ohne_preis', 'zustand_fehlt', 'ohne_katalog', 'spielstatus', 'sprache'].filter((f) => filter[f]).length;
  const weg = ['weg', 'verkauft', 'abgegeben', 'alle'].includes(filter.bestand);
  const digital = filter.bestand === 'digital';
  const verpackung = filter.bestand === 'verpackung';

  // Mehrere Exemplare/Varianten desselben Katalogeintrags zu einer Karte zusammenfassen
  const karten = [];
  if (artikel) {
    const gruppen = new Map();
    for (const a of artikel) {
      const schluessel = gruppiert && a.katalog_id ? `k${a.katalog_id}` : `a${a.id}`;
      if (!gruppen.has(schluessel)) {
        gruppen.set(schluessel, { artikel: a, exemplare: 0 });
        karten.push(gruppen.get(schluessel));
      }
      gruppen.get(schluessel).exemplare += 1;
    }
  }
  const hatFilter = Boolean(filter.serie_id || filter.typ || filter.q || filter.plattform_id || aktiveFilter || weg || digital || verpackung || filter.verliehen || lagerortFilter || filter.ohne_lagerort);

  return (
    <Layout route={route} titel="Meine Sammlung">
      <div className="space-y-3">
        <TourAngebot tour="sammlung" />
        <TourAngebot tour="eintrag" nach="sammlung" />
        <SpendeFrage />
        {filter.ohne_katalog === '1' && <Nachzuordnung zurListe onFertig={() => setNeuLaden((n) => n + 1)} />}
        <Andockpunkt name="sammlung.oben" />
        <div className="flex gap-2">
          <label className="relative flex-1" data-tour="sammlung-suche">
            <span className="sr-only">Sammlung durchsuchen</span>
            <Symbol name="suche" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-leise" />
            <input
              type="search"
              value={suchtext}
              onChange={(e) => setSuchtext(e.target.value)}
              placeholder="Titel, Plattform, Farbe …"
              className="eingabe pl-10"
            />
          </label>
          <button
            type="button"
            onClick={() => setFilterOffen((o) => !o)}
            className={`knopf-sekundaer relative px-3 ${filterOffen ? 'border-akzent' : ''}`}
            data-tour="sammlung-filter"
            aria-expanded={filterOffen}
            aria-label="Filter anzeigen"
          >
            <Symbol name="filter" />
            <span className="hidden sm:inline">Filter</span>
            {aktiveFilter > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-akzent text-[11px] text-akzent-text">
                {aktiveFilter}
              </span>
            )}
          </button>
        </div>

        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Nach Artikeltyp filtern" data-tour="sammlung-typen">
          <button type="button" className={!filter.typ ? 'chip-aktiv' : 'chip'} onClick={() => setzeFilter({ typ: undefined })}>
            Alle
          </button>
          {ARTIKELTYPEN.map((t) => (
            <button
              key={t.value}
              type="button"
              className={filter.typ === t.value ? 'chip-aktiv' : 'chip'}
              title={t.beschreibung}
              onClick={() => setzeFilter({ typ: filter.typ === t.value ? undefined : t.value, merch_kategorie: undefined })}
            >
              <Symbol name={t.value} className="size-4" />
              {t.mehrzahl}
            </button>
          ))}
          {filter.typ === 'merch' && MERCH_KATEGORIEN.map((k) => (
            <button key={k.value} type="button" className={filter.merch_kategorie === k.value ? 'chip-aktiv' : 'chip'} title={k.beschreibung}
              onClick={() => setzeFilter({ merch_kategorie: filter.merch_kategorie === k.value ? undefined : k.value })}>
              {k.label}
            </button>
          ))}
          <button type="button" className={weg ? 'chip-aktiv' : 'chip'} onClick={() => setzeFilter({ bestand: weg ? undefined : 'weg' })}
            title="Verkaufte, verschenkte und getauschte Exemplare">
            Verkauft & abgegeben
          </button>
          <button type="button" className={filter.verliehen === '1' ? 'chip-aktiv' : 'chip'}
            onClick={() => setzeFilter({ verliehen: filter.verliehen === '1' ? undefined : '1' })}>
            Verliehen
          </button>
          <button type="button" className={filter.bestand === 'digital' ? 'chip-aktiv' : 'chip'}
            onClick={() => setzeFilter({ bestand: filter.bestand === 'digital' ? undefined : 'digital' })} title="Digitale Spiele, z. B. aus Steam">
            Digital
          </button>
          {(anzahlen.verpackung > 0 || verpackung) && (
            <button type="button" className={verpackung ? 'chip-aktiv' : 'chip'}
              onClick={() => setzeFilter({ bestand: verpackung ? undefined : 'verpackung' })} title="Leere Hüllen und Verpackungen ohne Spiel">
              Leere Hüllen
            </button>
          )}
          {benutzer?.funktionen?.lagerort && <a href="#/lagerorte" className="chip">📍 Lagerorte</a>}
        </div>
        {filter.serie_id && (
          <p className="flex items-center justify-between gap-2 rounded-xl bg-karte-hover p-3 text-sm" data-testid="serien-filter">
            <a className="underline" href={`#/serien/${filter.serie_id}`}>Nur Figuren einer Serie – zur Serienseite</a>
            <button type="button" className="underline" onClick={() => setzeFilter({ serie_id: undefined })}>Filter entfernen</button>
          </p>
        )}
        {(lagerortFilter || filter.ohne_lagerort) && (
          <p className="flex items-center justify-between gap-2 rounded-xl bg-karte-hover p-3 text-sm">
            <span>📍 {lagerortFilter || 'Ohne Lagerort'}</span>
            <button type="button" className="underline" onClick={() => setzeFilter({ lagerort_ort: undefined, lagerort_regal: undefined, lagerort_fach: undefined, ohne_lagerort: undefined })}>Filter entfernen</button>
          </p>
        )}
        {digital && (
          <p className="rounded-xl bg-karte-hover p-3 text-sm text-leise">
            Digitale Spiele (z. B. aus deiner Steam-Bibliothek) – deutlich gekennzeichnet, sie zählen nicht zur Sammlung und zum Sammlungswert.
            Importieren und aktualisieren unter <a href="#/import" className="underline">Import</a>.
          </p>
        )}
        {verpackung && (
          <p className="rounded-xl bg-karte-hover p-3 text-sm text-leise">
            Leere Hüllen und Verpackungen ohne Spiel („Nur OVP“) – sie dienen den Fotos für die Datenbank und zählen nicht zur Sammlung, zum Sammlungswert und zu Statistiken.
          </p>
        )}
        {weg && (
          <p className="rounded-xl bg-karte-hover p-3 text-sm text-leise">
            Nicht mehr in deinem Besitz – zählt weder zur Sammlung noch zum Sammlungswert. Erlöse und Gewinn/Verlust siehst du in der{' '}
            <a href="#/statistik" className="underline">Statistik</a>.
            <select className="eingabe mt-2 w-auto py-1 text-sm" value={filter.bestand} onChange={(e) => setzeFilter({ bestand: e.target.value })} aria-label="Bestand">
              <option value="weg">Verkauft und abgegeben</option>
              {BESTAND.filter((b) => !['besitz', 'digital', 'verpackung'].includes(b.value)).map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
              <option value="alle">Alle (auch im Besitz)</option>
            </select>
          </p>
        )}

        {plattformen.length > 1 && (
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1" role="group" aria-label="Nach Plattform filtern">
            {plattformen.map((p) => {
              const aktiv = String(p.id) === filter.plattform_id;
              return (
                <button key={p.id ?? p.plattform} type="button" title={p.plattform} disabled={!p.id}
                  className={`${aktiv ? 'chip-aktiv' : 'chip'} px-2.5 py-1 text-xs`}
                  onClick={() => setzeFilter({ plattform_id: aktiv ? undefined : String(p.id) })}>
                  {p.kurz ?? p.plattform}<span className="opacity-70">{p.anzahl}</span>
                </button>
              );
            })}
          </div>
        )}

        {filterOffen && (
          <div className="karte grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="flex items-center gap-2 self-end pb-2.5 text-sm">
              <input type="checkbox" className="size-4 accent-akzent" checked={gruppiert} onChange={(e) => setzeFilter({ einzeln: e.target.checked ? undefined : '1' })} />
              Exemplare gruppieren
            </label>
            <Auswahl label="Region" wert={filter.region} onChange={(v) => setzeFilter({ region: v })} optionen={REGIONEN} />
            <Auswahl label="Zustand" wert={filter.zustand} onChange={(v) => setzeFilter({ zustand: v })} optionen={ZUSTAENDE} />
            <Auswahl label="Vollständigkeit" wert={filter.vollstaendigkeit} onChange={(v) => setzeFilter({ vollstaendigkeit: v })} optionen={VOLLSTAENDIGKEITEN} />
            <Auswahl label="Herkunft" wert={filter.herkunft} onChange={(v) => setzeFilter({ herkunft: v })} optionen={HERKUNFT} />
            <Auswahl label="Spielstatus" wert={filter.spielstatus} onChange={(v) => setzeFilter({ spielstatus: v })} optionen={SPIELSTATUS} />
            <Auswahl label="Sprache (laut IGDB)" wert={filter.sprache} onChange={(v) => setzeFilter({ sprache: v })}
              optionen={SPRACH_FILTER.map(([value, label]) => ({ value, label }))} />
            <label className="flex items-center gap-2 self-end pb-2.5 text-sm">
              <input type="checkbox" className="size-4 accent-akzent" checked={filter.ohne_preis === '1'} onChange={(e) => setzeFilter({ ohne_preis: e.target.checked ? '1' : undefined })} />
              Nur ohne Kaufpreis
            </label>
            <label className="flex items-center gap-2 self-end pb-2.5 text-sm">
              <input type="checkbox" className="size-4 accent-akzent" checked={filter.zustand_fehlt === '1'} onChange={(e) => setzeFilter({ zustand_fehlt: e.target.checked ? '1' : undefined })} />
              Nur ohne Zustandsbewertung
            </label>
            <label className="flex items-center gap-2 self-end pb-2.5 text-sm" title="Exemplare, die keinem Eintrag aus dem Katalog zugeordnet sind (oder nur einem eigenen, privaten Eintrag)">
              <input type="checkbox" className="size-4 accent-akzent" checked={filter.ohne_katalog === '1'} onChange={(e) => setzeFilter({ ohne_katalog: e.target.checked ? '1' : undefined })} />
              Nur ohne Katalogeintrag
            </label>
            <label>
              <span className="beschriftung">Sortierung</span>
              <select className="eingabe" value={filter.sortierung ?? 'neueste'} data-testid="sammlung-sortierung"
                onChange={(e) => {
                  try { localStorage.setItem(SORTIERUNG_SCHLUESSEL, e.target.value); } catch { /* ohne Speicher nur für diesen Aufruf */ }
                  setzeFilter({ sortierung: e.target.value });
                }}>
                {SORTIERUNGEN.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            {hatFilter && (
              <button type="button" className="knopf-sekundaer sm:col-span-2 lg:col-span-5" onClick={() => { setSuchtext(''); merken(FILTER_SCHLUESSEL, null); navigiere('/sammlung'); }}>
                Alle Filter zurücksetzen
              </button>
            )}
          </div>
        )}

        {fehler && <p className="karte border-gefahr/40 p-4 text-sm text-gefahr" role="alert">{fehler}</p>}

        {artikel === null && !fehler && <Ladeplatzhalter />}

        {artikel?.length === 0 && (
          <div className="karte flex flex-col items-center gap-3 px-6 py-12 text-center">
            <Symbol name={filter.typ ?? 'spiel'} className="size-12 text-leise/60" />
            {hatFilter ? (
              <>
                <p className="font-semibold">Keine passenden Artikel gefunden.</p>
                <p className="text-sm text-leise">Probiere einen anderen Suchbegriff oder setze die Filter zurück.</p>
              </>
            ) : (
              <>
                <p className="text-lg font-semibold">Deine Sammlung ist noch leer</p>
                <p className="max-w-sm text-sm text-leise">
                  Füge dein erstes Spiel, deine erste Konsole oder dein Zubehör hinzu – per Suche, Barcode-Scan oder als eigenen Eintrag.
                </p>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <a href="#/neu" className="knopf-primaer"><Symbol name="plus" />Hinzufügen</a>
                  <a href="#/neu?scan=1" className="knopf-sekundaer"><Symbol name="scan" />Barcode scannen</a>
                </div>
              </>
            )}
          </div>
        )}

        {artikel?.length > 0 && (
          <>
            {artikel.offline && <p className="rounded-xl bg-warnung/15 p-2 text-sm text-warnung">{artikel.offlineStand
              ? `Offline – deine Sammlung auf dem Stand vom ${new Date(artikel.offlineStand).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}.`
              : 'Offline – Suche und Filter nur in den zuletzt geladenen Daten.'}</p>}
            <p className="text-sm text-leise">
              {artikel.length === 1 ? '1 Eintrag' : `${artikel.length} Einträge`}
              {karten.length !== artikel.length && ` · ${karten.length} verschiedene`}
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {karten.map((k) => <ArtikelKarte key={k.artikel.id} artikel={k.artikel} exemplare={k.exemplare} />)}
            </div>
          </>
        )}

        {/* Unter der Sammlung: Zugang zu den digitalen Spielen (getrennt, zählen nicht zur Sammlung) */}
        {!filter.bestand && anzahlen.digital > 0 && artikel && (
          <a href="#/sammlung?bestand=digital" className="karte flex items-center justify-between gap-3 p-4 hover:bg-karte-hover">
            <span>
              <span className="mr-2 rounded bg-sky-600 px-2 py-0.5 text-xs font-bold tracking-widest text-white uppercase">Digital</span>
              <strong>{anzahlen.digital} digitale Spiele</strong>
              <span className="block text-sm text-leise">Steam, PlayStation Store, eShop … – getrennt von deiner Sammlung</span>
            </span>
            <Symbol name="weiter" className="size-5 shrink-0 text-leise" />
          </a>
        )}
        {filter.bestand === 'digital' && (
          <a href="#/neu" className="text-sm text-akzent-hell underline">Digitales Spiel von Hand hinzufügen (z. B. PlayStation Store) – beim Anlegen „Digitale Version“ ankreuzen</a>
        )}
      </div>
    </Layout>
  );
}

function Auswahl({ label, wert, onChange, optionen }) {
  return (
    <label>
      <span className="beschriftung">{label}</span>
      <select className="eingabe" value={wert ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Alle</option>
        {optionen.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

function Ladeplatzhalter() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6" aria-label="Wird geladen …">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="karte aspect-[3/5] animate-pulse" />
      ))}
    </div>
  );
}
