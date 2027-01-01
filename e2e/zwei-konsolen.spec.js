// Spiel für zwei Konsolen einer Generation (z. B. Smart Delivery): Hinweis, welche Plattform man wählt.
import { test, expect } from '@playwright/test';
import { anmelden } from './hilfen.js';

test('Hinweis bei Spielen für Xbox One und Xbox Series X|S', async ({ page }) => {
  await anmelden(page, 'admin');
  const beide = await (await page.request.post('/api/katalog', { data: { typ: 'spiel', titel: 'Zwei Konsolen (E2E)', plattformen: ['Xbox One', 'Xbox Series X|S'], veroeffentlichen: true } })).json();
  const eine = await (await page.request.post('/api/katalog', { data: { typ: 'spiel', titel: 'Eine Konsole (E2E)', plattformen: ['Xbox One'], veroeffentlichen: true } })).json();
  await page.goto(`/?app=1#/neu/formular?typ=spiel&katalog=${beide.id}`);
  await expect(page.getByTestId('hinweis-zwei-konsolen')).toContainText('Erschienen für XOne und XSX');
  await page.goto(`/?app=1#/neu/formular?typ=spiel&katalog=${eine.id}`);
  await expect(page.getByRole('heading', { name: 'Eine Konsole (E2E)' }).or(page.getByText('Eine Konsole (E2E)').first())).toBeVisible();
  await expect(page.getByTestId('hinweis-zwei-konsolen')).toHaveCount(0);
});
