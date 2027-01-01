// Schnellerfassung: eindeutige Barcodes sofort in die Sammlung, sonst Spiel und Konsole wählen, „Später“ merkt den Barcode.
import { test, expect } from '@playwright/test';
import { anmelden, fehlerSammeln } from './hilfen.js';

test('Schnellerfassung: sofort, mit Auswahl und für später', async ({ page }) => {
  const fehler = fehlerSammeln(page);
  await anmelden(page, `schnell_${Date.now() % 100000}`);
  const titel = `Schnelltest ${Date.now() % 100000}`;
  const eintrag = await (await page.request.post('/api/katalog', { data: { typ: 'spiel', titel, plattformen: ['Nintendo 64'] } })).json();
  // Barcode einmal zuordnen (gelernt), das Exemplar danach wieder löschen
  const vorher = await (await page.request.post('/api/artikel', { data: { typ: 'spiel', titel, katalog_id: eintrag.id, plattform: 'Nintendo 64', barcode: '4000000000013' } })).json();
  await page.request.delete(`/api/artikel/${vorher.id}`);

  await page.goto('/?app=1#/neu');
  await page.getByTestId('neu-schnell').click();
  await expect(page).toHaveURL(/#\/neu\/schnell/);
  const scanner = page.getByRole('dialog', { name: 'Barcode scannen' });
  const eingabe = scanner.getByPlaceholder('Barcode manuell eingeben');

  // Eindeutig: sofort erfasst
  await eingabe.fill('4000000000013');
  await eingabe.press('Enter');
  await expect(scanner.getByTestId('schnell-anzahl')).toHaveText('1');
  await expect(scanner.getByRole('status')).toContainText(titel);

  // Unbekannt: Titel suchen, Spiel und Konsole wählen, weiter
  await eingabe.fill('4000000000020');
  await eingabe.press('Enter');
  const auswahl = page.getByRole('dialog', { name: 'Spiel und Konsole wählen' });
  await auswahl.getByLabel('Titel suchen').fill(titel);
  await auswahl.getByRole('button', { name: 'Suchen' }).click();
  await auswahl.getByTestId('schnell-treffer').getByRole('button', { name: new RegExp(titel) }).click();
  await expect(auswahl.getByLabel('Konsole')).not.toHaveValue('');
  await auswahl.getByRole('button', { name: 'Hinzufügen & weiter' }).click();
  await expect(auswahl).toHaveCount(0);
  await expect(scanner.getByTestId('schnell-anzahl')).toHaveText('2');

  // Für später
  await eingabe.fill('4000000000037');
  await eingabe.press('Enter');
  await auswahl.getByRole('button', { name: 'Später' }).click();
  await scanner.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByTestId('schnell-liste').getByRole('listitem')).toHaveCount(2);
  await expect(page.getByTestId('schnell-spaeter')).toContainText('4000000000037');
  const artikel = await (await page.request.get('/api/artikel')).json();
  expect(artikel.filter((a) => a.titel === titel && a.plattform === 'Nintendo 64')).toHaveLength(2);
  expect(fehler).toEqual([]);
});
