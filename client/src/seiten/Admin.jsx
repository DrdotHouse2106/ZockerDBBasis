// Administration: Übersicht, Benutzer & Rollen, Server-Einstellungen, rechtliche Seiten, Sicherungen.
// Zusatzmodule ergänzen eigene Reiter (MODUL.adminReiter) und Abschnitte (Andockpunkte „admin.*“).
import { useEffect, useState } from 'react';
import { ROLLEN } from '../../../shared/konstanten.js';
import { api } from '../api.js';
import { anzahl, datumDe, dateigroesse } from '../format.js';
import { useSitzung } from '../sitzung.js';
import Layout from '../komponenten/Layout.jsx';
import Symbol from '../komponenten/Symbole.jsx';
import SpeicherAnzeige from '../komponenten/SpeicherAnzeige.jsx';
import Avatar from '../komponenten/Avatar.jsx';
import AdminEinstellungen from './AdminEinstellungen.jsx';
import { useHinweis } from '../komponenten/Hinweise.jsx';
import { MODUL, Andockpunkt } from '../erweiterungen.jsx';
import { MerkmalVorschlaege } from '../komponenten/Wartung.jsx';
import { AdminZockerdb } from '../komponenten/Zockerdb.jsx';
import AdminUpdate from '../komponenten/AdminUpdate.jsx';
import { TourAngebot } from '../tour.jsx';
import { FREISTELL_SYSTEME, apiUrl } from '../zugang.js';

const REITER = [['uebersicht', 'Übersicht'], ['benutzer', 'Benutzer & Rollen'], ['einstellungen', 'Einstellungen'], ['rechtliches', 'Rechtliches'], ['sicherungen', 'Sicherungen']];
const MODUL_REITER = MODUL.adminReiter ?? [];

export default function Admin({ route }) {
  const reiter = route.parameter.reiter ?? 'uebersicht';
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState(null);
  const laden = () => api.adminUebersicht().then(setDaten).catch((e) => setFehler(e.message));
  useEffect(() => { laden(); }, [reiter]);

  return (
    <Layout route={route} titel="Administration" zurueck="/einstellungen">
      <div className="mx-auto max-w-5xl space-y-4">
        <TourAngebot tour="administration" titel="Neu in der Administration?" />
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4" role="tablist" data-tour="admin-reiter">
          {[...REITER, ...MODUL_REITER.map((r) => [r.id, r.titel])].map(([wert, label]) => (
            <a key={wert} href={`#/admin?reiter=${wert}`} data-tour={`admin-reiter-${wert}`} role="tab" aria-selected={reiter === wert} className={reiter === wert ? 'chip-aktiv' : 'chip'}>{label}</a>
          ))}
        </div>
        {fehler && <p className="text-gefahr" role="alert">{fehler}</p>}
        {reiter === 'uebersicht' && daten && <Uebersicht d={daten} />}
        {reiter === 'benutzer' && <Benutzer />}
        {reiter === 'einstellungen' && <AdminEinstellungen />}
        {reiter === 'rechtliches' && <Rechtliches />}
        {reiter === 'sicherungen' && <Sicherungen />}
        {MODUL_REITER.filter((r) => r.id === reiter).map((r) => <r.Komponente key={r.id} d={daten} onNeu={laden} />)}
      </div>
    </Layout>
  );
}

/** Fotos freistellen: Warteschlange der Helfer-Geräte, vorhandene Fotos nachträglich einreihen. */
function FreistellenStand() {
  const zeigeHinweis = useHinweis();
  const [stand, setStand] = useState(null);
  const laden = () => api.adminFreistellen().then(setStand).catch(() => setStand(null));
  useEffect(() => { laden(); }, []);
  if (!stand) return null;
  return (
    <section className="karte space-y-2 p-4" data-testid="freistellen-stand">
      <h2 className="font-semibold">Fotos freistellen</h2>
      <p className="text-sm text-leise">
        {anzahl(stand.offen)} offen · {anzahl(stand.inArbeit)} in Arbeit · {anzahl(stand.fertig)} erledigt · {anzahl(stand.zuPruefen)} warten auf die Entscheidung des Fotografen
        {stand.fehler ? ` · ${anzahl(stand.fehler)} nicht freistellbar` : ''} · {anzahl(stand.helfer)} Helfer-Geräte
      </p>
      <p className="text-xs text-leise">
        Helfer sind Handys mit eingebauter Freistellung (App{FREISTELL_SYSTEME ? `, ${FREISTELL_SYSTEME}` : ''}) – Admins und Moderatoren sowie unter „Benutzer“ freigeschaltete Konten,
        jeweils mit Häkchen im eigenen Konto. Unterwegs liefern sie die Maske, der Server legt sie über das Foto; der Fotograf prüft das Ergebnis.
      </p>
      <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={async () => {
        try {
          const r = await api.adminFreistellenNachholen();
          zeigeHinweis(r.eingereiht ? `${anzahl(r.eingereiht)} vorhandene Fotos eingereiht.` : 'Alle passenden Fotos sind schon eingereiht.');
          setStand(r);
        } catch (e) { zeigeHinweis(e.message, 'fehler'); }
      }}>Vorhandene Fotos einreihen</button>
      {stand.zuPruefen > 0 && (
        <a href="#/freistellen-pruefen" className="knopf-primaer ml-2 inline-flex px-3 py-1.5" data-testid="admin-freistellen-pruefen">Freistellungen prüfen</a>
      )}
    </section>
  );
}

function Kachel({ titel, wert, hinweis, href }) {
  const Tag = href ? 'a' : 'div';
  return (
    <Tag href={href} className={`karte block p-4 ${href ? 'hover:border-akzent/60 hover:bg-karte-hover' : ''}`}>
      <p className="text-xs font-semibold tracking-wide text-leise uppercase">{titel}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{wert}</p>
      {hinweis && <p className="text-xs text-leise">{hinweis}</p>}
    </Tag>
  );
}

function Uebersicht({ d }) {
  const dienste = [
    ['IGDB (Spieldaten)', d.dienste.igdb], ['Öffentlicher Katalog', d.dienste.oeffentlicherKatalog],
    ['Registrierung offen', d.dienste.registrierungOffen], ['2FA-Pflicht', d.dienste.zweiFaktorPflicht], ['Scans teilen erlaubt', d.dienste.medienTeilen], ['Fotos teilen erlaubt', d.dienste.fotosTeilen],
    ['Fotos freistellen (Helfer-Geräte)', d.dienste.fotosFreistellen],
    // Dienste von Zusatzmodulen (Bezeichnungen in d.dienstNamen)
    ...Object.entries(d.dienstNamen ?? {}).map(([schluessel, label]) => [label, d.dienste[schluessel]]),
  ];
  return (
    <div className="space-y-4">
      <Andockpunkt name="admin.uebersicht.oben" d={d} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kachel titel="Benutzer" wert={anzahl(d.benutzer)} hinweis={`+${d.neueBenutzer7Tage} in 7 Tagen`} href="#/admin?reiter=benutzer" />
        <Kachel titel="Moderationsteam" wert={anzahl(d.moderatoren)} hinweis="Admins & Moderatoren" href="#/admin?reiter=benutzer" />
        <Kachel titel="Mit 2FA" wert={`${anzahl(d.mitZweiFaktor)} / ${anzahl(d.benutzer)}`} />
        <Kachel titel="Katalog (global)" wert={anzahl(d.katalogFreigegeben)} hinweis={`${d.katalogGepflegt != null ? `davon ${anzahl(d.katalogGepflegt)} gepflegt (für Suchmaschinen sichtbar) · ` : ''}${anzahl(d.katalogPrivat)} private Einträge`} href="#/katalog" />
        <Kachel titel="Artikel in Sammlungen" wert={anzahl(d.artikel)} />
        <Kachel titel="Freigegebene Scans" wert={anzahl(d.medienFreigegeben)} />
        {d.speicher && <Kachel titel="Upload-Speicher gesamt" wert={dateigroesse(d.speicher.gesamt) || '0 KB'} />}
        {d.freistellen?.aktiv && <Kachel titel="Fotos freistellen" wert={`${anzahl(d.freistellen.offen)} offen`} hinweis={`${anzahl(d.freistellen.zuPruefen)} zu prüfen · ${anzahl(d.freistellen.helfer)} Helfer-Geräte`} />}
        <Andockpunkt name="admin.uebersicht.kacheln" d={d} Kachel={Kachel} />
      </div>
      {d.freistellen?.aktiv && <FreistellenStand />}
      <MerkmalVorschlaege />
      <section className="karte space-y-2 p-4" data-tour="admin-datenqualitaet">
        <h2 className="font-semibold">Datenqualität</h2>
        <p className="text-sm text-leise">Prüft, ob Spiele, Konsolen, Zubehör, Merch und Fotos richtig angelegt wurden: ohne Katalogeintrag, Plattform oder Region, Plattform, Region oder Fassung im Titel, doppelte eigene Katalogeinträge, mehrdeutige Barcodes, Fotos mit falscher Region, Plattformen ohne Konsolen-Eintrag. Der Bericht enthält keine Namen oder E-Mail-Adressen.</p>
        <a className="knopf-sekundaer inline-block" href={apiUrl('/api/admin/datenqualitaet')} download>Bericht herunterladen</a>
      </section>
      <Ladezeiten />
      <Andockpunkt name="admin.uebersicht" d={d} />
      <AdminZockerdb />
      <AdminUpdate />
      <section className="karte p-4">
        <h2 className="mb-2 font-semibold">Dienste & Einstellungen</h2>
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {dienste.map(([label, an]) => (
            <li key={label} className="flex items-center gap-2">
              <span className={`size-2 rounded-full ${an ? 'bg-erfolg' : 'bg-leise/40'}`} aria-hidden="true" />{label}: <strong>{an ? 'an' : 'aus'}</strong>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-leise">Geändert werden diese Einstellungen in der .env-Datei des Servers (siehe README).</p>
      </section>
    </div>
  );
}

function Benutzer() {
  const { benutzer } = useSitzung();
  const zeigeHinweis = useHinweis();
  const [liste, setListe] = useState(null);
  const [suche, setSuche] = useState('');
  const [rolle, setRolle] = useState('');
  const laden = () => api.adminBenutzer().then(setListe).catch((e) => zeigeHinweis(e.message, 'fehler'));
  useEffect(() => { laden(); }, []);

  const aktion = (fn, meldung) => async () => {
    try { await fn(); zeigeHinweis(meldung); laden(); } catch (e) { zeigeHinweis(e.message, 'fehler'); }
  };
  // Eingriffe in ein anderes Administrator-Konto verlangen das eigene Passwort (und den 2FA-Code, falls aktiv); null = abgebrochen
  const adminBestaetigung = (b) => {
    if (b.rolle !== 'admin') return {};
    const passwort = window.prompt(`${b.benutzername} ist Administrator. Bitte bestätige mit deinem eigenen Passwort:`);
    if (!passwort) return null;
    if (!benutzer?.totp_aktiv) return { passwort };
    const code = window.prompt('Dein aktueller 2FA-Code:');
    return code ? { passwort, code } : null;
  };
  const gefiltert = (liste ?? []).filter((b) => (!rolle || b.rolle === rolle)
    && (!suche || `${b.benutzername} ${b.anzeigename ?? ''}`.toLowerCase().includes(suche.toLowerCase())));

  return (
    <div className="space-y-3">
      <p className="karte p-3 text-sm text-leise">
        <strong className="text-text">Rollen:</strong> <em>Moderatoren</em> prüfen Einreichungen und Meldungen, bearbeiten Katalogeinträge,
        Varianten, Plattformen und Kauflinks. <em>Administratoren</em> dürfen zusätzlich Benutzer verwalten und die rechtlichen Seiten ändern.
      </p>
      <Zugangsanfragen />
      <Einladungen />
      <div className="flex gap-2">
        <input className="eingabe flex-1" type="search" placeholder="Benutzer suchen …" value={suche} onChange={(e) => setSuche(e.target.value)} />
        <select className="eingabe w-40" value={rolle} onChange={(e) => setRolle(e.target.value)} aria-label="Nach Rolle filtern">
          <option value="">Alle Rollen</option>
          {ROLLEN.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>
      {gefiltert.map((b) => (
        <section key={b.id} className="karte space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Avatar avatar={b.avatar} name={b.anzeigename || b.benutzername} groesse="klein" />
            <strong>{b.anzeigename || b.benutzername}</strong>
            <span className="text-sm text-leise">@{b.benutzername}</span>
            {b.rolle !== 'nutzer' && <span className="abzeichen text-akzent-hell">{ROLLEN.find((r) => r.value === b.rolle)?.label}</span>}
            {b.totp_aktiv ? <span className="abzeichen text-erfolg">2FA</span> : <span className="abzeichen">ohne 2FA</span>}
            {b.sammlung_oeffentlich ? <span className="abzeichen">öffentlich</span> : null}
            {b.gesperrt ? <span className="abzeichen text-gefahr">gesperrt</span> : null}
            {b.freistellen_hilft ? <span className="abzeichen" title="Das Handy dieses Benutzers hilft beim Freistellen von Fotos">Freistell-Helfer</span>
              : b.freistellen_helfer ? <span className="abzeichen text-leise" title="Freigeschaltet, Häkchen im Konto noch nicht gesetzt">Freistellen freigeschaltet</span> : null}
            <Andockpunkt name="admin.benutzer.abzeichen" b={b} />
          </div>
          <Andockpunkt name="admin.benutzer" b={b} laden={laden} />
          <p className="text-xs text-leise">
            {b.email ? `${b.email} · ` : 'ohne E-Mail · '}{b.eintraege} Einträge · registriert {datumDe(b.erstellt_am)} · zuletzt angemeldet {b.letzte_anmeldung ? datumDe(b.letzte_anmeldung) : 'nie'}
          </p>
          <SpeicherAnzeige info={b.speicher} kompakt />
          <p className="text-xs text-leise">
            Speicherlimit: {b.speicher.eigenesLimit === null ? `Standard (${b.rolle === 'admin' ? 'unbegrenzt für Admins' : `${anzahl(b.speicher.standardMb)} MB`})`
              : b.speicher.eigenesLimit === 0 ? 'unbegrenzt' : `${anzahl(b.speicher.eigenesLimit)} MB (individuell)`}
            {' · '}
            <button type="button" className="text-akzent-hell underline" onClick={() => {
              const eingabe = window.prompt(`Speicherlimit für ${b.benutzername} in MB (0 = unbegrenzt, leer = Standard):`, b.speicher.eigenesLimit ?? '');
              if (eingabe === null) return;
              const wert = eingabe.trim() === '' ? null : Number(eingabe.trim().replace(',', '.'));
              aktion(() => api.adminBenutzerAendern(b.id, { speicher_limit_mb: wert }), 'Speicherlimit gespeichert.')();
            }}>ändern</button>
          </p>
          {b.id !== benutzer?.id ? (
            <div className="flex flex-wrap items-center gap-2">
              {b.rolle === 'nutzer' && (
                <button type="button" className="knopf-primaer px-3 py-1.5" onClick={aktion(() => api.adminBenutzerAendern(b.id, { rolle: 'moderator' }), `${b.benutzername} ist jetzt Moderator.`)}>
                  <Symbol name="schild" className="size-4" />Zum Moderator machen
                </button>
              )}
              {b.avatar?.url && (
                <button type="button" className="knopf-sekundaer px-3 py-1.5" data-testid="avatar-entfernen" title="Unpassendes Profilbild entfernen – der Benutzer wird benachrichtigt"
                  onClick={() => window.confirm(`Profilbild von ${b.benutzername} entfernen?`) && aktion(() => api.adminAvatarEntfernen(b.id), 'Profilbild entfernt – der Benutzer wurde benachrichtigt.')()}>
                  Profilbild entfernen
                </button>
              )}
              {b.rolle === 'nutzer' && (
                <button type="button" className="knopf-sekundaer px-3 py-1.5" data-testid="freistellen-freischalten"
                  title="Das Handy dieses Benutzers darf Fotos anderer aus der Warteschlange freistellen (nur geteilte Fotos); das Häkchen setzt er selbst im Konto"
                  onClick={aktion(() => api.adminBenutzerAendern(b.id, { freistellen_helfer: !b.freistellen_helfer }),
                    b.freistellen_helfer ? 'Freischaltung fürs Freistellen entzogen.' : `${b.benutzername} darf jetzt beim Freistellen helfen – er wurde benachrichtigt.`)}>
                  {b.freistellen_helfer ? 'Freistellen: Freischaltung entziehen' : 'Darf beim Freistellen helfen'}
                </button>
              )}
              <label className="flex items-center gap-2 text-sm">
                <span className="text-leise">Rolle:</span>
                <select className="eingabe py-1.5" value={b.rolle} onChange={(e) => {
                  const bestaetigung = e.target.value !== 'admin' ? adminBestaetigung(b) : {};
                  if (bestaetigung) aktion(() => api.adminBenutzerAendern(b.id, { rolle: e.target.value, ...bestaetigung }), 'Rolle geändert.')();
                }}>
                  {ROLLEN.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </label>
              <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={() => {
                const bestaetigung = !b.gesperrt ? adminBestaetigung(b) : {};
                if (bestaetigung) aktion(() => api.adminBenutzerAendern(b.id, { gesperrt: !b.gesperrt, ...bestaetigung }), b.gesperrt ? 'Entsperrt.' : 'Gesperrt und abgemeldet.')();
              }}>{b.gesperrt ? 'Entsperren' : 'Sperren'}</button>
              {b.totp_aktiv ? (
                <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={() => {
                  if (!window.confirm(`2FA für ${b.benutzername} zurücksetzen? Nur tun, wenn die Identität geprüft wurde.`)) return;
                  const bestaetigung = adminBestaetigung(b);
                  if (bestaetigung) aktion(() => api.admin2faZuruecksetzen(b.id, bestaetigung), '2FA zurückgesetzt.')();
                }}>2FA zurücksetzen</button>
              ) : null}
              <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={() => {
                const pw = window.prompt(`Neues Passwort für ${b.benutzername} (mind. 10 Zeichen):`);
                if (!pw) return;
                const bestaetigung = adminBestaetigung(b);
                if (bestaetigung) aktion(() => api.adminPasswort(b.id, pw, bestaetigung), 'Passwort gesetzt, alle Sitzungen beendet.')();
              }}>Passwort setzen</button>
              <button type="button" className="knopf-gefahr px-3 py-1.5" onClick={() => {
                if (!window.confirm(`Konto ${b.benutzername} mit allen Daten endgültig löschen?`)) return;
                const bestaetigung = adminBestaetigung(b);
                if (bestaetigung) aktion(() => api.adminBenutzerLoeschen(b.id, bestaetigung), 'Konto gelöscht.')();
              }}>Löschen</button>
            </div>
          ) : <p className="text-xs text-leise">Das bist du.</p>}
        </section>
      ))}
      {liste && gefiltert.length === 0 && <p className="text-sm text-leise">Keine Benutzer gefunden.</p>}
    </div>
  );
}

const inEinemMonat = () => new Date(Date.now() + 31 * 86_400_000).toISOString().slice(0, 10);

function Rechtliches() {
  const [seiten, setSeiten] = useState([]);
  useEffect(() => { api.seiten().then(setSeiten).catch(() => {}); }, []);
  return (
    <div className="space-y-3">
      <p className="karte p-3 text-sm">
        Diese Seiten sind für alle ohne Anmeldung erreichbar und in der Fußzeile verlinkt. Sie enthalten <strong>Vorlagen</strong> –
        bitte alle Angaben in [eckigen Klammern] ersetzen. Die Vorlagen sind keine Rechtsberatung.
      </p>
      <ul className="karte divide-y divide-rand overflow-hidden">
        {seiten.map((s) => (
          <li key={s.slug}>
            <a href={`#/seite/${s.slug}`} className="flex items-center gap-3 p-4 hover:bg-karte-hover">
              <Symbol name="dokument" className="size-5 text-akzent-hell" />
              <span className="flex-1"><strong>{s.titel}</strong><span className="block text-xs text-leise">zuletzt geändert {datumDe(s.aktualisiert_am)}</span></span>
              <span className="text-sm text-leise">Ansehen & bearbeiten</span>
              <Symbol name="weiter" className="size-5 text-leise" />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Sicherungen() {
  const zeigeHinweis = useHinweis();
  const [s, setS] = useState(null);
  const [laeuft, setLaeuft] = useState(false);
  const laden = () => api.adminSicherungen().then(setS).catch((e) => zeigeHinweis(e.message, 'fehler'));
  useEffect(() => { laden(); }, []);
  if (!s) return <p className="text-leise">Wird geladen …</p>;
  const Liste = ({ titel, eintraege }) => (
    <section className="karte space-y-2 p-4 text-sm">
      <h2 className="font-semibold">{titel} ({eintraege.length})</h2>
      {eintraege.length === 0 ? <p className="text-leise">Noch keine Sicherung vorhanden.</p> : (
        <ul className="divide-y divide-rand">
          {eintraege.map((e) => (
            <li key={e.name} className="flex flex-wrap justify-between gap-2 py-1.5">
              <code className="break-all">{e.name}</code>
              <span className="text-leise">{dateigroesse(e.groesse)} · {new Date(e.erstellt_am).toLocaleString('de-DE')}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <div className="space-y-3">
      <section className="karte space-y-2 p-4 text-sm">
        <h2 className="font-semibold">Automatische Datenbank-Sicherung</h2>
        {!s.verzeichnis ? <p className="text-leise">Nicht verfügbar (Datenbank im Arbeitsspeicher).</p> : (
          <>
            <p className="text-leise">
              {s.aktiv ? `Aktiv: täglich eine Sicherung, aufbewahrt werden die letzten ${s.tage} Tage und ${s.monate} Monate.` : 'Ausgeschaltet (Administration → Einstellungen).'}
              {' '}Ordner: <code className="break-all">{s.verzeichnis}</code>
            </p>
            <p className="text-leise">
              Gesichert wird die Datenbank (Sammlungen, Konten, Katalog, Einstellungen). Fotos und Scans liegen im Upload-Ordner –
              sichere das gesamte Datenverzeichnis zusätzlich, z. B. per Proxmox-Backup, und bewahre eine Kopie außer Haus auf.
            </p>
            {s.letzterFehler && <p className="text-gefahr">Letzter Fehler: {s.letzterFehler}</p>}
            <button type="button" className="knopf-primaer" disabled={laeuft} onClick={async () => {
              setLaeuft(true);
              try { setS(await api.adminSicherungStarten()); zeigeHinweis('Sicherung erstellt.'); } catch (e) { zeigeHinweis(e.message, 'fehler'); }
              setLaeuft(false);
            }}>{laeuft ? 'Wird gesichert …' : 'Jetzt sichern'}</button>
          </>
        )}
      </section>
      <Andockpunkt name="admin.sicherungen" s={s} setS={setS} />
      <Liste titel="Tägliche Sicherungen" eintraege={s.taeglich} />
      <Liste titel="Monatliche Sicherungen" eintraege={s.monatlich} />
    </div>
  );
}

/** Anfragen von Interessenten, wenn die Registrierung geschlossen ist (Formular auf der Anmeldeseite). */
function Zugangsanfragen() {
  const zeigeHinweis = useHinweis();
  const [liste, setListe] = useState([]);
  const [link, setLink] = useState(null); // { email, link } – ohne E-Mail-Versand zum Kopieren
  const laden = () => api.adminZugangsanfragen().then(setListe).catch(() => {});
  useEffect(() => { laden(); }, []);
  if (!liste.length) return null;

  async function einladen(a) {
    try {
      const r = await api.adminZugangsanfrageEinladen(a.id);
      if (r.versendet) zeigeHinweis(`Einladung an ${r.an} verschickt.`);
      else setLink({ email: r.anfrage_email, link: r.link });
      if (r.fehler) zeigeHinweis(r.fehler, 'fehler');
      laden();
    } catch (f) { zeigeHinweis(f.message, 'fehler'); }
  }
  async function loeschen(a) {
    try { await api.adminZugangsanfrageLoeschen(a.id); laden(); } catch (f) { zeigeHinweis(f.message, 'fehler'); }
  }
  const offen = liste.filter((a) => a.status === 'offen').length;

  return (
    <section className="karte space-y-3 p-4">
      <h2 className="font-semibold">Zugangsanfragen {offen > 0 && <span className="text-sm font-normal text-leise">({anzahl(offen)} offen)</span>}</h2>
      <p className="text-sm text-leise">
        Interessenten haben bei geschlossener Registrierung um einen Zugang gebeten. „Einladen“ schickt einen Einladungslink an die
        angegebene Adresse (ohne E-Mail-Versand bekommst du den Link zum Weitergeben). Anfragen werden nach 90 Tagen gelöscht.
      </p>
      {link && (
        <div className="space-y-2 rounded-lg border border-erfolg/50 p-3 text-sm" role="status">
          <p>Einladungslink für {link.email} – wird nur jetzt angezeigt, bitte selbst weitergeben:</p>
          <input className="eingabe font-mono text-xs" readOnly value={link.link} onFocus={(e) => e.target.select()} />
        </div>
      )}
      <ul className="space-y-2 text-sm">
        {liste.map((a) => (
          <li key={a.id} className="rounded-lg border border-rand p-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 break-words font-medium">{a.name ? `${a.name} · ` : ''}{a.email}</span>
              <span className="text-xs text-leise">{datumDe(a.erstellt_am.slice(0, 10))}{a.status === 'eingeladen' ? ' · eingeladen' : ''}</span>
            </div>
            {a.nachricht && <p className="mt-1 whitespace-pre-line break-words text-leise">{a.nachricht}</p>}
            <div className="mt-2 flex gap-3">
              {a.status === 'offen' && <button type="button" className="text-xs text-akzent-hell underline" onClick={() => einladen(a)}>Einladen</button>}
              <button type="button" className="text-xs text-gefahr underline" onClick={() => loeschen(a)}>{a.status === 'offen' ? 'Ablehnen & löschen' : 'Entfernen'}</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Einladungslink für Bekannte – funktioniert auch bei geschlossener Registrierung, einmal nutzbar. */
function Einladungen() {
  const zeigeHinweis = useHinweis();
  const [liste, setListe] = useState([]);
  const [notiz, setNotiz] = useState('');
  const [email, setEmail] = useState('');
  const [neu, setNeu] = useState(null);
  const laden = () => api.adminEinladungen().then(setListe).catch(() => {});
  useEffect(() => { laden(); }, []);

  async function erstellen(e) {
    e.preventDefault();
    try {
      const ergebnis = await api.adminEinladungErstellen({ notiz, email: email.trim() || undefined, tage: 7 });
      setNeu(ergebnis);
      if (ergebnis.versendet) zeigeHinweis(`Einladung an ${ergebnis.an} verschickt.`);
      if (ergebnis.fehler) zeigeHinweis(ergebnis.fehler, 'fehler');
      setNotiz('');
      setEmail('');
      laden();
    } catch (f) { zeigeHinweis(f.message, 'fehler'); }
  }
  const kopieren = async () => {
    try { await navigator.clipboard.writeText(neu.link); zeigeHinweis('Link kopiert.'); } catch { zeigeHinweis('Bitte den Link markieren und kopieren.', 'fehler'); }
  };
  const offen = liste.filter((e) => !e.benutzt_am && new Date(`${e.laeuft_ab.replace(' ', 'T')}Z`) > new Date());

  return (
    <section className="karte space-y-3 p-4">
      <h2 className="font-semibold">Jemanden einladen</h2>
      <p className="text-sm text-leise">
        Erstellt einen Link, mit dem sich jemand ein Konto anlegen kann – auch wenn die Registrierung geschlossen ist.
        Benutzername und Passwort wählt er selbst. Der Link gilt 7 Tage und nur für ein Konto. Mit E-Mail-Adresse wird die
        Einladung direkt verschickt; kopieren lässt sich der Link trotzdem.
      </p>
      <form onSubmit={erstellen} className="flex flex-col gap-2 sm:flex-row">
        <input className="eingabe min-w-0 sm:flex-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} placeholder="E-Mail-Adresse (optional – dann wird verschickt)" />
        <input className="eingabe min-w-0 sm:flex-1" value={notiz} onChange={(e) => setNotiz(e.target.value)} maxLength={100} placeholder="Für wen? (nur als Notiz, z. B. „Kumpel Max“)" />
        <button type="submit" className="knopf-primaer">{email.trim() ? 'Einladung verschicken' : 'Einladungslink erstellen'}</button>
      </form>
      {neu && (
        <div className="space-y-2 rounded-lg border border-erfolg/50 p-3 text-sm" role="status">
          <p>{neu.versendet ? `Per E-Mail an ${neu.an} verschickt. ` : ''}Link für {neu.notiz ?? 'die Einladung'} – wird nur jetzt angezeigt:</p>
          <input className="eingabe font-mono text-xs" readOnly value={neu.link} onFocus={(e) => e.target.select()} />
          <button type="button" className="knopf-sekundaer px-3 py-1.5" onClick={kopieren}>Link kopieren</button>
        </div>
      )}
      {liste.length > 0 && (
        <ul className="space-y-1 text-sm">
          {liste.slice(0, 10).map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{e.notiz ?? 'Einladung'}</span>
              <span className="text-xs text-leise">
                {e.benutzt_am ? `angenommen von @${e.benutzt_von ?? '–'}` : offen.includes(e) ? `gültig bis ${datumDe(e.laeuft_ab.slice(0, 10))}` : 'abgelaufen'}
              </span>
              <button type="button" className="text-xs text-gefahr underline" onClick={async () => { await api.adminEinladungLoeschen(e.id).catch(() => {}); laden(); }}>
                {offen.includes(e) ? 'zurückziehen' : 'entfernen'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Ladezeiten des Servers seit dem Start (oder dem letzten Zurücksetzen) als Datei – zum Eingrenzen langsamer Seiten. */
function Ladezeiten() {
  const zeigeHinweis = useHinweis();
  const zuruecksetzen = () => api.adminMessungZuruecksetzen()
    .then(() => zeigeHinweis('Messung neu gestartet.'), (e) => zeigeHinweis(e.message, 'fehler'));
  return (
    <section className="karte space-y-2 p-4" data-tour="admin-ladezeiten">
      <h2 className="font-semibold">Ladezeiten</h2>
      <p className="text-sm text-leise">Misst seit dem Start des Servers, wie lange jede Anfrage dauert: je Bereich Anzahl, Mittel und die langsamsten 5 %, dazu einzelne Anfragen über 0,3 Sekunden, abgebrochene Ladevorgänge (Web oder App) und die Uhrzeit, wenn der ganze Server länger als eine Sekunde hing. Ohne Namen, Inhalte oder Suchbegriffe. Ein Update startet die Messung neu.</p>
      <div className="flex flex-wrap gap-2">
        <a className="knopf-sekundaer inline-block" href={apiUrl('/api/admin/messung')} download>Bericht herunterladen</a>
        <button type="button" className="knopf-sekundaer" onClick={zuruecksetzen}>Neu starten</button>
      </div>
    </section>
  );
}
