// Werkstatt: offene Defekte aller Exemplare, Konsolen mit fehlendem Netzteil/Kabel/Controller (laut Beilagen) und die letzten
// Arbeiten – je Defekt „Behoben“ und die Ersatzteilsuche (Andockpunkt „wartung.ersatzteile“, z. B. mit Partner-Links).
import { useEffect, useState } from 'react';
import { WARTUNGSARTEN } from '../../../shared/konstanten.js';
import { api } from '../api.js';
import Layout from '../komponenten/Layout.jsx';
import Cover from '../komponenten/Cover.jsx';
import { Andockpunkt } from '../erweiterungen.jsx';
import { Behoben, datumAnzeige, ersatzteilBegriff } from '../komponenten/Wartung.jsx';
import { TourAngebot } from '../tour.jsx';

const ARTEN = WARTUNGSARTEN.map((a) => a.value);
const art = (wert) => WARTUNGSARTEN.find((a) => a.value === wert) ?? { label: wert, icon: '📝' };
const plattformVon = (z) => z.plattform_name ?? z.plattform ?? '';
const bildVon = (z) => (z.bild_datei ? `/api/dateien/${z.bild_datei}` : z.cover_url);

function Exemplar({ z, children }) {
  return (
    <li className="karte flex gap-3 p-3">
      <a href={`#/artikel/${z.artikel_id}`} className="shrink-0"><Cover url={bildVon(z)} typ={z.typ} alt="" className="aspect-[3/4] w-12 rounded" /></a>
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <a href={`#/artikel/${z.artikel_id}`} className="block truncate font-semibold hover:underline">{z.titel}</a>
        {plattformVon(z) && <p className="text-xs text-leise">{plattformVon(z)}</p>}
        {children}
      </div>
    </li>
  );
}

export default function Werkstatt({ route }) {
  const [d, setD] = useState(null);
  const [fehler, setFehler] = useState(null);
  const laden = () => api.werkstatt().then(setD).catch((e) => setFehler(e.message));
  useEffect(() => { laden(); }, []);

  return (
    <Layout route={route} titel="Werkstatt" zurueck="/einstellungen">
      <div className="mx-auto max-w-3xl space-y-4 pb-8" data-tour="werkstatt">
        <TourAngebot tour="werkstatt" />
        {fehler && <p className="karte p-4 text-gefahr">{fehler}</p>}
        {!d && !fehler && <p className="text-leise">Wird geladen …</p>}
        {d && (
          <>
            <section className="space-y-2">
              <h2 className="font-semibold">Offene Defekte {d.offen.length > 0 && <span className="text-leise">({d.offen.length})</span>}</h2>
              {d.offen.length === 0 ? (
                <p className="karte p-4 text-sm text-leise">Nichts kaputt. 🎉 Defekte trägst du auf der Seite eines Exemplars unter „Zustand & Wartung“ mit „⚠️ Defekt“ ein.</p>
              ) : (
                <ul className="space-y-2" data-testid="werkstatt-offen">
                  {d.offen.map((z) => (
                    <Exemplar key={z.id} z={z}>
                      <p className="text-warnung">⚠️ {z.notiz}<span className="text-xs text-leise"> · seit {datumAnzeige(z.datum)}</span></p>
                      {z.teil && <p className="text-xs text-leise">Ersatzteil: {z.teil}</p>}
                      <div className="flex flex-wrap items-center gap-2">
                        <Behoben eintrag={z} arten={ARTEN} onFertig={laden} />
                        <Andockpunkt name="wartung.ersatzteile" suchbegriff={ersatzteilBegriff(plattformVon(z), z.teil, z.notiz)} />
                      </div>
                    </Exemplar>
                  ))}
                </ul>
              )}
            </section>

            {d.fehlend.length > 0 && (
              <section className="space-y-2">
                <h2 className="font-semibold">Fehlt laut Beilagen</h2>
                <p className="text-xs text-leise">Konsolen, bei denen in der Beilagen-Checkliste Netzteil, Kabel oder Controller nicht abgehakt sind.</p>
                <ul className="space-y-2" data-testid="werkstatt-fehlend">
                  {d.fehlend.map((z) => (
                    <Exemplar key={z.artikel_id} z={z}>
                      {z.fehlt.map((teil) => (
                        <p key={teil} className="flex flex-wrap items-center gap-2">
                          <span>✗ {teil}</span>
                          <Andockpunkt name="wartung.ersatzteile" suchbegriff={ersatzteilBegriff(plattformVon(z), `${teil} original`)} />
                        </p>
                      ))}
                    </Exemplar>
                  ))}
                </ul>
              </section>
            )}

            <section className="space-y-2">
              <h2 className="font-semibold">Zuletzt erledigt</h2>
              {d.erledigt.length === 0 ? <p className="karte p-4 text-sm text-leise">Noch keine Reparaturen oder Wartungen eingetragen.</p> : (
                <ul className="karte divide-y divide-rand text-sm">
                  {d.erledigt.map((z) => (
                    <li key={z.id} className="flex items-start gap-2 p-3">
                      <span aria-hidden="true">{art(z.art).icon}</span>
                      <span className="min-w-0 flex-1">
                        <a href={`#/artikel/${z.artikel_id}`} className="font-semibold hover:underline">{z.titel}</a>
                        <span className="text-leise"> · {art(z.art).label} · {datumAnzeige(z.datum)}</span>
                        {z.notiz && <span className="block text-leise">{z.notiz}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Layout>
  );
}
