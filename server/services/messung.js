// Ladezeiten messen: je Anfrage-Muster Anzahl und Dauer, dazu die langsamsten Einzelanfragen und die Blockade
// der Ereignisschleife (SQLite arbeitet synchron – eine langsame Abfrage hält alle anderen auf).
// Nur im Arbeitsspeicher, ohne Nutzer, Inhalte oder Suchbegriffe (Pfade ohne Abfrageteil, Nummern als :id).
import { monitorEventLoopDelay } from 'node:perf_hooks';

const GRENZE_MS = 300;
const MAX_LANGSAM = 300;
const MAX_PROBEN = 200;
const MAX_MUSTER = 500;
const HAENGER_MS = 1000;
const MAX_HAENGER = 50;

// Hinter diesen Abschnitten stehen Namen oder Tokens – im Bericht nur als Platzhalter (Module ergänzen ihre über verdecke())
const VERDECKT = new Set(['einladung', 'sammlung', 'seiten', 'bild']);

/** Pfad zu einem Muster: Zahlen → :id, Dateinamen und Kennungen → :datei, Namen und Tokens → :wert; Client-Seiten nur mit dem ersten Abschnitt. */
export function muster(pfad) {
  const teile = pfad.split('?')[0].split('/');
  if (teile[1] !== 'api') {
    if (teile[1] === 'assets') return '/assets/*';
    if (teile.at(-1).includes('.')) return '/(Datei)';
    return teile.length > 2 ? `/${teile[1].slice(0, 30)}/*` : '/(Seite)';
  }
  return teile.map((t, i) => (/^\d+$/.test(t) ? ':id' : t.includes('.') || /^[0-9a-f-]{16,}$/i.test(t) ? ':datei'
    : VERDECKT.has(teile[i - 1]) || t.length > 40 || /[^a-z0-9_-]/i.test(t) ? ':wert' : t)).join('/').slice(0, 120);
}

const ms = (n) => Math.round(n * 10) / 10;

export function erstelleMessung({ grenzeMs = GRENZE_MS } = {}) {
  let seit = new Date().toISOString();
  let routen = new Map();
  let langsam = [];
  const schleife = monitorEventLoopDelay({ resolution: 20 });
  schleife.enable();
  // Wann hing der Server ganz? Der Takt kommt dann zu spät – so lassen sich lange Blockaden einer Hintergrundaufgabe zuordnen
  let haenger = [];
  let takt = performance.now();
  setInterval(() => {
    const jetzt = performance.now();
    const verzug = jetzt - takt - HAENGER_MS / 2;
    takt = jetzt;
    if (verzug < HAENGER_MS) return;
    haenger.push({ zeit: new Date().toISOString(), ms: Math.round(verzug) });
    if (haenger.length > MAX_HAENGER) haenger.shift();
  }, HAENGER_MS / 2).unref();

  function middleware(req, res, next) {
    const start = process.hrtime.bigint();
    res.on('close', () => {
      const dauer = Number(process.hrtime.bigint() - start) / 1e6;
      let schluessel = `${req.method} ${muster(req.originalUrl)}`;
      if (!routen.has(schluessel) && routen.size >= MAX_MUSTER) schluessel = '(weitere)';
      const abgebrochen = !res.writableFinished;
      let r = routen.get(schluessel);
      if (!r) routen.set(schluessel, (r = { anzahl: 0, summe: 0, max: 0, langsam: 0, abgebrochen: 0, proben: [] }));
      r.anzahl++;
      r.summe += dauer;
      r.max = Math.max(r.max, dauer);
      if (abgebrochen) r.abgebrochen++;
      r.proben.push(dauer);
      if (r.proben.length > MAX_PROBEN) r.proben.shift();
      if (dauer >= grenzeMs || abgebrochen) {
        if (dauer >= grenzeMs) r.langsam++;
        langsam.push({
          zeit: new Date().toISOString(), anfrage: schluessel, status: res.statusCode, ms: Math.round(dauer),
          bytes: Number(res.getHeader('content-length')) || null, abgebrochen,
          client: req.get('x-zockerdb-client') === 'app' ? 'app' : 'web',
        });
        if (langsam.length > MAX_LANGSAM) langsam.shift();
      }
    });
    next();
  }

  function bericht() {
    const p = (liste, anteil) => {
      const s = [...liste].sort((a, b) => a - b);
      return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * anteil))] : 0;
    };
    const anfragen = [...routen].map(([anfrage, r]) => ({
      anfrage, anzahl: r.anzahl, mittel_ms: ms(r.summe / r.anzahl), p95_ms: ms(p(r.proben, 0.95)), max_ms: ms(r.max),
      ueber_grenze: r.langsam, abgebrochen: r.abgebrochen,
    })).sort((a, b) => b.p95_ms - a.p95_ms);
    const speicher = process.memoryUsage();
    return {
      erstellt: new Date().toISOString(), seit, grenze_ms: grenzeMs, laufzeit_s: Math.round(process.uptime()),
      speicher_mb: { rss: Math.round(speicher.rss / 1048576), heap: Math.round(speicher.heapUsed / 1048576) },
      blockade_ms: { p50: ms(schleife.percentile(50) / 1e6), p99: ms(schleife.percentile(99) / 1e6), max: ms(schleife.max / 1e6) },
      haenger: [...haenger].reverse(), // `zeit` = Ende der Blockade
      anfragen,
      langsam: [...langsam].reverse(),
    };
  }

  function zuruecksetzen() {
    seit = new Date().toISOString();
    routen = new Map();
    langsam = [];
    haenger = [];
    schleife.reset();
  }

  const verdecke = (abschnitte) => { for (const a of abschnitte) VERDECKT.add(a); };

  return { middleware, bericht, zuruecksetzen, verdecke };
}
