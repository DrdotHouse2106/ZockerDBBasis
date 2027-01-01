import { useEffect } from 'react';
import Symbol from './Symbole.jsx';
import { MARKE } from '../../../shared/marke.js';
import { navigiere, zurueck as zurueckZu } from '../router.js';
import { useSitzung } from '../sitzung.js';
import Avatar from './Avatar.jsx';
import Fusszeile from './Fusszeile.jsx';
import Glocke from './Glocke.jsx';
import Startfrage from './Startfrage.jsx';
import { MODUL, Andockpunkt } from '../erweiterungen.jsx';
import { istEinfach } from '../../../shared/konstanten.js';

// Der Eintrag neben der Sammlung kann von einem Zusatzmodul kommen (zockerdb.de: „Wert“), sonst die Statistik.
// Ein Zusatzmodul mit eigener Startseite (MODUL.startseite = { pfad, label, symbol }) setzt sie an die erste Stelle; das Scannen
// steckt dann auf der Seite „Hinzufügen“ (großer Knopf) und braucht keinen eigenen Tab.
const WEITERES = MODUL.hauptnavigation ?? { pfad: '/statistik', label: 'Statistik', symbol: 'statistik' };
/** Hauptnavigation – im einfachen Modus ohne die Startseite des Zusatzmoduls (Entdecken), dafür mit „Scannen“. */
function navigation(einfach) {
  const start = einfach ? null : MODUL.startseite ?? null;
  return [
    ...(start ? [start] : []),
    { pfad: MODUL.startseite ? '/sammlung' : '/', label: 'Sammlung', symbol: 'sammlung' },
    WEITERES,
    { pfad: '/neu', label: 'Hinzufügen', symbol: 'plus', hervorgehoben: true },
    ...(start ? [] : [{ pfad: '/neu?scan=1', label: 'Scannen', symbol: 'scan' }]),
    { pfad: '/einstellungen', label: 'Mehr', symbol: 'einstellungen' },
  ];
}

// Zusätzliche Einträge nur in der Desktop-Navigation (im einfachen Modus nur der Katalog)
const NUR_DESKTOP = [
  { pfad: '/katalog', label: 'Katalog', symbol: 'suche', einfach: true },
  { pfad: '/kalender', label: 'Kalender', symbol: 'kalender' },
  ...(MODUL.desktop ?? []),
];

const MEHR_PFADE = ['/einstellungen', '/konto', '/statistik', '/admin', '/druck', '/katalog', '/seite', '/konvolute', '/ideen', '/kalender', '/verliehen', '/lagerorte', ...(MODUL.mehrPfade ?? [])];

function istAktiv(eintrag, route) {
  if (eintrag.pfad === '/' || eintrag.pfad === '/sammlung') return route.pfad === '/' || route.pfad === '/sammlung' || route.pfad.startsWith('/artikel');
  if (eintrag.pfad === '/einstellungen') return MEHR_PFADE.some((p) => route.pfad.startsWith(p));
  if (eintrag.pfad === '/neu?scan=1') return route.pfad === '/neu' && route.parameter.scan === '1';
  if (eintrag.pfad === '/neu') return route.pfad.startsWith('/neu') && route.parameter.scan !== '1';
  return route.pfad.startsWith(eintrag.pfad);
}

/**
 * `titelImInhalt={false}`: Die Seite zeigt ihren Titel selbst groß an (z. B. Spieleseite) – am Desktop keine zweite Überschrift.
 * `vollbild`: Seite mit eigenem Scrollbereich (z. B. der Feed) – feste Bildschirmhöhe, keine Fußzeile, die Seite selbst
 * lässt sich nicht verschieben (sonst rutscht am iPhone der ganze Inhalt samt Feed weg). Impressum & Co. stehen unter „Mehr“.
 */
export default function Layout({ route, titel, zurueck, aktionen, titelImInhalt = true, vollbild = false, children }) {
  const { benutzer, auth } = useSitzung();
  useEffect(() => {
    if (!vollbild) return undefined;
    const html = document.documentElement;
    const vorher = [html.style.overflow, html.style.overscrollBehavior];
    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    return () => { [html.style.overflow, html.style.overscrollBehavior] = vorher; };
  }, [vollbild]);
  const einfach = istEinfach(benutzer);
  const NAVIGATION = navigation(einfach);
  // Desktop: die zusätzlichen Einträge stehen nach den ersten Plätzen (Startseite, Sammlung, Wert/Statistik)
  const DESKTOP_AB = NAVIGATION[0].pfad === '/sammlung' || NAVIGATION[0].pfad === '/' ? 2 : 3;
  const desktop = NUR_DESKTOP.filter((e) => (!e.sichtbar || e.sichtbar(auth)) && (!einfach || e.einfach));
  // Öffentliche Katalogseiten ohne Anmeldung: schlanker Rahmen ohne Navigation
  if (!benutzer) {
    return (
      <div className="min-h-dvh pb-10">
        <header className="sticky top-0 z-30 border-b border-rand/60 bg-flaeche/85 backdrop-blur-md" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
            <a href="#/katalog" className="flex items-center gap-2 font-bold" aria-label="Zum Katalog">
              <img src="/icons/icon.svg" alt="" className="size-8" />
              <span className="hidden sm:inline">{MARKE.name}</span>
            </a>
            <h1 className="min-w-0 flex-1 truncate text-lg font-bold">{titel}</h1>
            <a href="#/" className="knopf-primaer px-3 py-1.5">Anmelden</a>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 pt-4">{children}</main>
        <Fusszeile />
      </div>
    );
  }
  return (
    <div className={vollbild ? 'h-dvh overflow-hidden' : 'min-h-dvh pb-24 md:pb-10'} data-vollbild={vollbild || undefined}>
      <header className="sticky top-0 z-30 border-b border-rand/60 bg-flaeche/85 backdrop-blur-md" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        {/* Etwas breiter als der Inhalt, damit die beschrifteten Menüpunkte am Desktop neben Logo und Symbolen Platz haben */}
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4">
          {zurueck ? (
            <button
              type="button"
              onClick={() => (typeof zurueck === 'string' ? zurueckZu(zurueck) : window.history.back())}
              className="-ml-2 rounded-lg p-2 text-leise hover:bg-karte hover:text-text"
              aria-label="Zurück"
            >
              <Symbol name="zurueck" className="size-6" />
            </button>
          ) : (
            <a href="#/" className="flex shrink-0 items-center gap-2 font-bold" aria-label={MODUL.startseite && !einfach ? 'Zur Startseite' : 'Zur Sammlung'}>
              <img src="/icons/icon.svg" alt="" className="size-8" />
              <span className="hidden sm:inline">{MARKE.name}</span>
            </a>
          )}
          {/* Am Desktop steht der Titel unter der Kopfleiste – neben der Navigation wäre er abgeschnitten */}
          <h1 className="min-w-0 flex-1 truncate text-lg font-bold sm:text-center md:hidden">{titel}</h1>
          <div className="hidden flex-1 md:block" />
          {aktionen}
          <Andockpunkt name="kopfleiste" />
          <Glocke />
          <a href="#/konto" className="shrink-0 rounded-full p-1 hover:bg-karte" aria-label="Konto" title="Konto" data-testid="kopf-avatar">
            <Avatar avatar={benutzer.avatar} name={benutzer.anzeigename} groesse="klein" />
          </a>
          <nav className="ml-2 hidden shrink-0 items-center gap-1 md:flex xl:ml-4" aria-label="Hauptnavigation">
            {[...NAVIGATION.slice(0, DESKTOP_AB), ...desktop, ...NAVIGATION.slice(DESKTOP_AB)].map((eintrag) => (
              <a
                key={eintrag.pfad}
                href={`#${eintrag.pfad}`}
                title={eintrag.label}
                aria-label={eintrag.label}
                data-tour={`nav-${eintrag.symbol}`}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium ${
                  istAktiv(eintrag, route) ? 'bg-karte text-text' : 'text-leise hover:text-text'
                }`}
              >
                <Symbol name={eintrag.symbol} className="size-4" />
                <span className="hidden xl:inline">{eintrag.label}</span>
              </a>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-4">
        {/* Einmalige Frage „einfach oder komplett?“ – nicht auf Vollbildseiten (Feed), dorthin führt „/“ erst nach der Antwort */}
        {!vollbild && <Startfrage />}
        {titel && titelImInhalt && <h1 className="mb-4 hidden text-2xl font-bold md:block">{titel}</h1>}
        {children}
      </main>
      {!vollbild && <Fusszeile />}

      <nav
        className="unten-sicher fixed inset-x-0 bottom-0 z-40 border-t border-rand/60 bg-flaeche/95 backdrop-blur-md md:hidden"
        aria-label="Hauptnavigation"
      >
        <div className="mx-auto grid h-14 max-w-md grid-cols-5">
          {NAVIGATION.map((eintrag) => {
            const aktiv = istAktiv(eintrag, route);
            return (
              <a
                key={eintrag.pfad}
                href={`#${eintrag.pfad}`}
                data-tour={`nav-${eintrag.symbol}`}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${aktiv ? 'text-akzent-hell' : 'text-leise'}`}
                aria-current={aktiv ? 'page' : undefined}
              >
                {eintrag.hervorgehoben ? (
                  <span className="-mt-5 flex size-12 items-center justify-center rounded-2xl bg-akzent text-akzent-text shadow-lg shadow-akzent/30">
                    <Symbol name={eintrag.symbol} className="size-6" />
                  </span>
                ) : (
                  <Symbol name={eintrag.symbol} className="size-6" />
                )}
                {eintrag.label}
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
