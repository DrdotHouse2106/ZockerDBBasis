// Konvolut mit Anzahl Teile: Hinweis, sobald alles erfasst ist, abschließen, danach unter „Abgeschlossen“ und nicht mehr in der Auswahl.
import { test, expect } from '@playwright/test';
import { anmelden } from './hilfen.js';

test('Konvolut abschließen, sobald alle Teile erfasst sind', async ({ page }) => {
  await anmelden(page, `konvolut_${Date.now() % 100000}`);
  const k = await (await page.request.post('/api/konvolute', { data: { name: 'Steelbook-Paket (E2E)', preis: '50', teile: '2' } })).json();
  for (const titel of ['Stray (E2E)', 'Origins (E2E)']) await page.request.post('/api/artikel', { data: { typ: 'spiel', titel, konvolut_id: k.id } });

  await page.goto(`/?app=1#/konvolut/${k.id}`);
  const hinweis = page.getByTestId('konvolut-vollstaendig');
  await expect(hinweis).toContainText('Alle 2 Teile sind erfasst');
  await hinweis.getByRole('button', { name: 'Abschließen' }).click();
  await expect(page.getByTestId('konvolut-abgeschlossen')).toBeVisible();

  await page.goto('/?app=1#/konvolute');
  const abgeschlossen = page.getByTestId('konvolute-abgeschlossen');
  await expect(abgeschlossen).toContainText('Abgeschlossen (1)');
  await abgeschlossen.locator('summary').click();
  await expect(abgeschlossen.getByText('2 von 2 Stück')).toBeVisible();
});
