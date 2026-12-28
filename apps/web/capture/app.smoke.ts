import { resolve } from 'node:path';
import { expect, openApp, openSample, settle, test } from './helpers';

/**
 * The built app through its main path, in one test: only the production build shows that the bundle
 * starts and that the chunks and the WebAssembly parser it loads later are there. The cases of each
 * step are the component tests'.
 */
const repo = resolve(__dirname, '../../..');

// The draft has to survive the reload.
test.use({ keepStorage: true });

test('opens, edits, imports, generates and restores a draft', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${message.text()} (${message.location().url})`);
  });

  await openApp(page);
  expect(errors, 'errors in the console after opening the app').toEqual([]);

  await openSample(page, 'order');
  const added = page.locator('app-node-card', { hasText: 'SmokeChecked' });
  await page.locator('.slot [aria-label="Add the next state"]').first().click();
  const prompt = page.locator('app-state-prompt');
  await prompt.locator('input[name=name]').fill('SmokeChecked');
  await prompt.locator('button[type=submit]').click();
  await expect(added).toBeVisible();

  await page.locator('.source-toggle').click();
  const source = page.locator('app-source-panel .cm-content');
  await expect(source).toContainText('name: SmokeChecked');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(added).toHaveCount(0);
  await expect(source).not.toContainText('SmokeChecked');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(added).toBeVisible();
  await expect(source).toContainText('name: SmokeChecked');

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import C#/ }).click();
  await (await chooser).setFiles(resolve(repo, 'samples/sagas/order/OrderStateMachine.cs'));
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('OrderStateMachine');
  await dialog.getByRole('button', { name: 'Open as new diagram' }).click();
  await expect(dialog).toHaveCount(0);
  await settle(page);

  await page.getByRole('button', { name: /Generate C#/ }).click();
  await expect(dialog.getByRole('tab', { name: /StateMachine\.cs$/ })).toBeVisible();
  await expect(dialog.getByLabel('Generated code')).toContainText('MassTransit');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  // A draft is written a moment after the last edit: wait for it, then leave the page.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.entries(localStorage).some(
          ([key, value]) => key.startsWith('ariadne:draft:') && value.includes('SmokeChecked'),
        ),
      ),
    )
    .toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'Restore order.saga.yaml' }).click();
  await expect(added).toBeVisible();

  expect(errors, 'errors in the console on the way').toEqual([]);
});
