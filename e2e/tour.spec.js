// Kurze Touren statt einer großen: Angebot beim ersten Besuch einer Seite, „Zeigen“/„Nein danke“/„Keine Einführungen mehr“,
// die Eintrags-Tour legt ein Beispiel an und löscht es am Ende wieder.
import { test, expect } from '@playwright/test';
import { anmelden, fehlerSammeln, keinQuerScrollen } from './hilfen.js';

const stand = async (page) => (await (await page.request.get('/api/auth/status')).json()).benutzer.touren;

/** Tour bis zum Ende durchklicken; `beiTitel(titel)` darf unterwegs prüfen. */
async function durchklicken(page, beiTitel = async () => {}) {
  const blase = page.getByRole('dialog');
  for (let i = 0; i < 30; i++) {
    await expect(blase).toBeVisible();
    const titel = await blase.locator('#tour-titel').textContent();
    await beiTitel(titel);
    const loeschen = blase.getByRole('button', { name: 'Fertig – Beispiel löschen' });
    if (await loeschen.isVisible()) { await loeschen.click(); break; }
    const fertig = blase.getByRole('button', { name: 'Fertig' });
    if (await fertig.isVisible()) { await fertig.click(); break; }
    await blase.getByRole('button', { name: 'Weiter' }).click();
    await expect(blase.locator('#tour-titel')).not.toHaveText(titel);
  }
  await expect(blase).toHaveCount(0);
}

test('Kurze Touren: Sammlung, danach „Ein Eintrag im Detail“ mit Beispiel', async ({ page }) => {
  const fehler = fehlerSammeln(page);
  await anmelden(page, `tour_${Date.now() % 100000}`);
  await page.goto('/?app=1#/sammlung');
  const angebot = page.locator('[data-tour-angebot="sammlung"]');
  await expect(angebot).toContainText('Kurze Einführung: Deine Sammlung');
  await expect(page.locator('[data-tour-angebot="eintrag"]')).toHaveCount(0); // erst nach der Sammlungs-Tour
  await angebot.getByRole('button', { name: 'Zeigen' }).click();
  await expect(page.getByRole('dialog')).toContainText('Willkommen');
  await durchklicken(page);
  await expect.poll(async () => (await stand(page)).sammlung).toBe('fertig');

  // Als Nächstes wird der Blick in einen Eintrag angeboten – mit Beispiel, das am Ende verschwindet
  const eintrag = page.locator('[data-tour-angebot="eintrag"]');
  await expect(eintrag).toBeVisible();
  await eintrag.getByRole('button', { name: 'Zeigen' }).click();
  let beispielGesehen = false;
  await durchklicken(page, async (titel) => {
    if (titel.startsWith('So sieht ein Eintrag aus')) {
      beispielGesehen = true;
      await expect(page.getByRole('heading', { level: 2, name: 'Super Mario World (Beispiel)' })).toBeVisible();
      await keinQuerScrollen(page);
    }
    if (titel.startsWith('Spielstatus')) await page.locator('[data-tour="artikel-spielstatus"] select').selectOption({ index: 2 });
  });
  expect(beispielGesehen).toBe(true);
  await expect.poll(async () => (await (await page.request.get('/api/artikel')).json()).length ?? 0).toBe(0);
  await expect.poll(async () => (await stand(page)).eintrag).toBe('fertig');
  await page.goto('/?app=1#/sammlung');
  await expect(page.locator('[data-tour-angebot]')).toHaveCount(0);
  expect(fehler).toEqual([]);
});

test('„Nein danke“ je Seite, „Keine Einführungen mehr“ für alle, unter „Mehr“ wieder einschaltbar', async ({ page }) => {
  await anmelden(page, `tour_aus_${Date.now() % 100000}`);
  await page.goto('/?app=1#/neu');
  await page.locator('[data-tour-angebot="hinzufuegen"]').getByRole('button', { name: 'Nein danke' }).click();
  await expect(page.locator('[data-tour-angebot="hinzufuegen"]')).toHaveCount(0);
  await expect.poll(async () => (await stand(page)).hinzufuegen).toBe('abgelehnt');

  await page.goto('/?app=1#/katalog');
  await page.locator('[data-tour-angebot="katalog"]').getByRole('button', { name: 'Keine Einführungen mehr' }).click();
  await expect.poll(async () => (await stand(page)).alle).toBe('abgelehnt');
  await page.goto('/?app=1#/sammlung');
  await expect(page.locator('[data-tour-angebot]')).toHaveCount(0);

  // Unter „Mehr → Hilfe & Touren“ wieder anbieten – und jede Tour direkt starten
  await page.goto('/?app=1#/einstellungen');
  await page.locator('[data-tour="mehr-touren"]').getByRole('button', { name: 'Wieder anbieten' }).click();
  await expect.poll(async () => (await stand(page)).alle).toBeUndefined();
  await page.goto('/?app=1#/sammlung');
  await expect(page.locator('[data-tour-angebot="sammlung"]')).toBeVisible();
});
