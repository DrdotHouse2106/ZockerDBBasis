// PAL-Führer: Frage für Frage zur Region (PAL-DE, PAL-UK, NTSC-U …) – Ergebnis mit Begründung, „Übernehmen“ setzt das Feld.
import { useEffect, useState } from 'react';
import { REGIONEN } from '../../../shared/konstanten.js';
import { ersteFrage, frageVon } from '../../../shared/regionfuehrer.js';

/** Knopf neben „Region“ samt Dialog. `onUebernehmen(region)` setzt das Feld. */
export default function RegionFuehrer({ typ, onUebernehmen }) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" className="mt-1 text-xs font-medium text-akzent-hell underline" onClick={() => setOffen(true)} data-testid="region-fuehrer">
        🧭 Region herausfinden (PAL-Führer)
      </button>
      {offen && <Dialog typ={typ} onSchliessen={() => setOffen(false)} onUebernehmen={(r) => { onUebernehmen(r); setOffen(false); }} />}
    </>
  );
}

function Dialog({ typ, onSchliessen, onUebernehmen }) {
  // Weg durch die Fragen (für „Zurück“) und das Ergebnis
  const [weg, setWeg] = useState([ersteFrage(typ)]);
  const [ergebnis, setErgebnis] = useState(null);
  const frage = frageVon(weg.at(-1));
  useEffect(() => {
    const taste = (e) => { if (e.key === 'Escape') onSchliessen(); };
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [onSchliessen]);

  const waehle = (a) => {
    if (a.weiter) setWeg((w) => [...w, a.weiter]);
    else setErgebnis(a);
  };
  const zurueck = () => {
    if (ergebnis) setErgebnis(null);
    else setWeg((w) => (w.length > 1 ? w.slice(0, -1) : w));
  };
  const name = ergebnis?.region ? REGIONEN.find((r) => r.value === ergebnis.region)?.label : null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="PAL-Führer"
      onClick={(e) => { if (e.target === e.currentTarget) onSchliessen(); }}>
      <div className="karte max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">🧭 PAL-Führer</h2>
          <button type="button" className="text-sm text-leise underline" onClick={onSchliessen}>Schließen</button>
        </div>
        {!ergebnis && frage && (
          <>
            <p className="text-xs text-leise">Frage {weg.length}</p>
            <p className="font-medium" data-testid="region-fuehrer-frage">{frage.frage}</p>
            {frage.hilfe && <p className="rounded-lg bg-karte-hover p-2 text-xs text-leise">{frage.hilfe}</p>}
            <div className="grid gap-2">
              {frage.antworten.map((a) => (
                <button key={a.text} type="button" className="knopf-sekundaer justify-start text-left" onClick={() => waehle(a)}>{a.text}</button>
              ))}
            </div>
          </>
        )}
        {ergebnis?.region && (
          <div className="space-y-2" data-testid="region-fuehrer-ergebnis">
            <p>Dein Exemplar ist sehr wahrscheinlich: <strong className="text-lg">{name}</strong></p>
            <p className="text-sm text-leise">{ergebnis.grund}</p>
            <button type="button" className="knopf-primaer w-full justify-center" onClick={() => onUebernehmen(ergebnis.region)}>Übernehmen</button>
          </div>
        )}
        {ergebnis?.ende === 'nummer' && (
          <div className="space-y-2">
            <p className="text-sm">Trag die Produktnummer im Formular unter <strong>„Modellnummer“</strong> ein. ZockerDB erkennt daraus die Region und schlägt sie direkt unter „Region“ zum Übernehmen vor.</p>
            <button type="button" className="knopf-primaer w-full justify-center" onClick={onSchliessen}>Verstanden</button>
          </div>
        )}
        {(weg.length > 1 || ergebnis) && <button type="button" className="text-sm text-leise underline" onClick={zurueck}>← Zurück</button>}
      </div>
    </div>
  );
}
