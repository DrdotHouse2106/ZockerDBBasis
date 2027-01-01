// Werkstatt: Defekt am Exemplar eintragen, in der Werkstatt sehen und als behoben markieren.
import { test, expect } from '@playwright/test';
import { fehlerSammeln, anmelden } from './hilfen.js';

test('Werkstatt: Defekt eintragen, Übersicht, behoben', async ({ page }) => {
  const fehler = fehlerSammeln(page);
  await anmelden(page, `werkstatt_${Date.now() % 100000}`);
  await page.request.put('/api/konto', { data: { funktionen: { wartung: true } } });
  const a = await (await page.request.post('/api/artikel', { data: { typ: 'konsole', titel: 'Werkstatt-Konsole (E2E)', plattform: 'PlayStation' } })).json();

  await page.goto(`/?app=1#/artikel/${a.id}`);
  await page.getByRole('button', { name: '⚠️ Defekt' }).click();
  await page.getByLabel('Notiz').fill('Laser liest keine CDs');
  await page.getByLabel('Ersatzteil').fill('Laser KSM-440');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('wartung-defekt')).toContainText('Laser liest keine CDs');

  // Über „Mehr“ in die Werkstatt
  await page.goto('/?app=1#/einstellungen');
  await page.locator('a[href="#/werkstatt"]').first().click();
  const offen = page.getByTestId('werkstatt-offen');
  await expect(offen).toContainText('Werkstatt-Konsole (E2E)');
  await expect(offen).toContainText('Ersatzteil: Laser KSM-440');
  await offen.getByRole('button', { name: '✓ Behoben' }).click();
  await offen.getByLabel('Was wurde gemacht?').selectOption('laufwerk');
  await offen.getByLabel('Was wurde gemacht', { exact: true }).fill('Laser getauscht');
  await offen.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Nichts kaputt.', { exact: false })).toBeVisible();
  await expect(page.getByText('Laser liest keine CDs – Laser getauscht')).toBeVisible();
  expect(fehler).toEqual([]);
});
