// Begleitetes Hinzufügen (im Konto einschaltbar): Feld für Feld mit Erklärung; PAL-Führer bestimmt die Region.
import { test, expect } from '@playwright/test';
import { fehlerSammeln, anmelden } from './hilfen.js';

test('Begleitet: ein Feld je Schritt, PAL-Führer setzt die Region, „Alle Felder“ zeigt die Liste', async ({ page }) => {
  const fehler = fehlerSammeln(page);
  await anmelden(page, `begleitet_${Date.now() % 100000}`);

  // Ausgeschaltet: wie gewohnt alle Felder
  await page.goto('/?app=1#/neu/formular?typ=spiel');
  await expect(page.getByLabel('Titel / Bezeichnung *')).toBeVisible();
  await expect(page.getByTestId('begleiter')).toHaveCount(0);

  // Im Konto einschalten
  await page.goto('/?app=1#/konto');
  await page.getByTestId('konto-eintragen').getByRole('checkbox', { name: /Begleitetes Hinzufügen/ }).check();
  await expect.poll(async () => (await (await page.request.get('/api/konto')).json()).funktionen.begleitet).toBe(true);

  await page.goto('/?app=1#/neu/formular?typ=spiel');
  const begleiter = page.getByTestId('begleiter');
  await expect(begleiter).toBeVisible();
  await expect(page.getByTestId('begleiter-titel')).toHaveText('Foto & Katalog');
  await expect(page.getByLabel('Titel / Bezeichnung *')).toBeHidden();
  // Gleich speichern ohne Titel: springt zum Schritt mit der Fehlermeldung
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(page.getByTestId('begleiter-titel')).toHaveText('Titel / Bezeichnung');
  await expect(page.getByText('Bitte einen Titel bzw. eine Bezeichnung angeben.')).toBeVisible();
  await begleiter.getByRole('button', { name: '← Zurück' }).click();
  await begleiter.getByRole('button', { name: '← Zurück' }).click();
  await begleiter.getByRole('button', { name: 'Weiter →' }).click();
  await expect(page.getByTestId('begleiter-titel')).toHaveText('Artikeltyp');
  await begleiter.getByRole('button', { name: 'Weiter →' }).click();
  await expect(page.getByTestId('begleiter-titel')).toHaveText('Titel / Bezeichnung');
  await page.getByLabel('Titel / Bezeichnung *').fill('Begleitet-Test (E2E)');
  await expect(begleiter).toContainText('wie er auf der Verpackung steht');

  // Bis zur Region weiter
  for (let i = 0; i < 10 && (await page.getByTestId('begleiter-titel').textContent()) !== 'Region'; i++) {
    await begleiter.getByRole('button', { name: 'Weiter →' }).click();
  }
  await expect(page.getByTestId('begleiter-titel')).toHaveText('Region');
  await page.getByTestId('region-fuehrer').click();
  const fuehrer = page.getByRole('dialog', { name: 'PAL-Führer' });
  await expect(fuehrer.getByTestId('region-fuehrer-frage')).toContainText('Alterskennzeichen');
  await fuehrer.getByRole('button', { name: /^PEGI/ }).click();
  await fuehrer.getByRole('button', { name: 'Nur Englisch' }).click();
  await expect(fuehrer.getByTestId('region-fuehrer-ergebnis')).toContainText('PAL – UK');
  await fuehrer.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(fuehrer).toHaveCount(0);
  await expect(page.getByLabel('Region')).toHaveValue('pal_uk');

  // Jederzeit zur gewohnten Liste
  await begleiter.getByRole('button', { name: 'Alle Felder auf einmal zeigen' }).click();
  await expect(page.getByTestId('begleiter')).toHaveCount(0);
  await expect(page.getByLabel('Titel / Bezeichnung *')).toBeVisible();
  await expect(page.getByLabel('Region')).toHaveValue('pal_uk');
  expect(fehler).toEqual([]);
});
