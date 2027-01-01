// Einmalige Frage nach der Anmeldung (Karte oben auf jeder Seite, bis sie beantwortet ist): „Wie möchtest du ZockerDB nutzen?“ – einfach (nur die Sammlung) oder komplett.
// Die Antwort steht in konto.funktionen.einfach, dass gefragt wurde in konto.touren.startfrage; umschalten unter Konto.
import { useState } from 'react';
import { MARKE } from '../../../shared/marke.js';
import { api } from '../api.js';
import { useSitzung } from '../sitzung.js';
import { MODUL } from '../erweiterungen.jsx';

export default function Startfrage() {
  const { benutzer, aktualisiere } = useSitzung();
  const [laeuft, setLaeuft] = useState(false);
  // Nur mit Zusatzfunktionen gibt es etwas auszublenden
  if (!benutzer || benutzer.touren?.startfrage || !MODUL.startseite) return null;
  const waehle = async (einfach) => {
    setLaeuft(true);
    try { await api.kontoAendern({ funktionen: { einfach }, touren: { startfrage: 'fertig' } }); await aktualisiere(); } finally { setLaeuft(false); }
  };
  return (
    <section className="mx-auto mb-4 max-w-3xl" aria-label="Wie möchtest du ZockerDB nutzen?" data-testid="startfrage">
      <div className="karte space-y-3 border-akzent/50 p-4">
        <h2 className="text-lg font-semibold">Wie möchtest du {MARKE.name} nutzen?</h2>
        <p className="text-sm text-leise">Du kannst das jederzeit unter Konto → Ansicht & Eintragen ändern. Deine Daten bleiben in beiden Fällen erhalten.</p>
        <button type="button" className="karte flex w-full items-start gap-3 p-3 text-left hover:bg-karte-hover" disabled={laeuft} onClick={() => waehle(true)} data-testid="startfrage-einfach">
          <span className="text-2xl" aria-hidden="true">📦</span>
          <span><span className="block font-semibold">Einfach – nur meine Sammlung</span>
            <span className="block text-sm text-leise">{MODUL.startfrage?.einfach ?? 'Spiele, Konsolen und Zubehör eintragen und wiederfinden, dazu Katalog, Statistik und Wert – ohne Zusatzfunktionen.'}</span></span>
        </button>
        <button type="button" className="karte flex w-full items-start gap-3 p-3 text-left hover:bg-karte-hover" disabled={laeuft} onClick={() => waehle(false)} data-testid="startfrage-komplett">
          <span className="text-2xl" aria-hidden="true">🎮</span>
          <span><span className="block font-semibold">Komplett – alles, was {MARKE.name} kann</span>
            <span className="block text-sm text-leise">{MODUL.startfrage?.komplett ?? 'Zusätzlich alle weiteren Funktionen – Community, Feed, Erfolge und Releasekalender.'}</span></span>
        </button>
      </div>
    </section>
  );
}
