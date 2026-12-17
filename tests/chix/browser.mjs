import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:16868';
const response = await fetch(origin + '/arr/new', {
	method: 'POST',
	headers: { origin },
	redirect: 'manual',
	body: new URLSearchParams({
		name: 'CI fixture',
		url: 'http://chix-fixture:7878',
		type: 'radarr',
		api_key: crypto.randomUUID()
	})
});
assert.ok(response.status === 303 || response.status === 200);
const instances = await (await fetch(origin + '/api/v1/arr')).json();
assert.equal(instances[0]?.name, 'CI fixture');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const button = (name) => page.getByRole('button', { name, exact: true });
page.setDefaultTimeout(15000);
page.on('dialog', (d) => d.accept());
page.on('pageerror', (e) => console.error(e.message));
try {
	await page.goto(origin + '/arr/1/automation');
	await button('Add rule').click();
	await page.getByLabel('Target profile').selectOption({ label: 'Economy' });
	await page.getByLabel('Value', { exact: true }).fill('Drama');
	await page.getByRole('switch', { name: /Enable profile and replacement actions/ }).click();
	await button('Save settings').click();
	await page.getByText('Settings saved', { exact: true }).waitFor();
	await button('Preview').first().click();
	await page.locator('article strong').filter({ hasText: 'Paper Moon Fixture' }).waitFor();
	await page.getByText('HD → Economy').waitFor();
	await page.getByText('Metadata and manual actions').click();
	await button('Inspect releases').click();
	await page.getByText('Approved HEVC fixture', { exact: true }).waitFor();
	await button('Select eligible page').click();
	await button('Apply selected (1)').click();
	await page.getByText(/Paper Moon Fixture · assigned/).waitFor();
	await button('Refresh from Arr').click();
	await page.getByText('Economy → Economy').waitFor();
	await button('Subtitle Protection').click();
	await page.getByText('Backup catalog').waitFor();
	await button('Storage Overview').click();
	await page.getByText('Confirmed savings').waitFor();
	await page.setViewportSize({ width: 390, height: 844 });
	await button('Activity').click();
	await page.getByText(/applied · Rule 1/).waitFor();
	console.log(
		'Verified rules, preview, candidate inspection, one approved edit, backup and storage views, and mobile activity.'
	);
} catch (e) {
	console.error((await page.locator('body').innerText()).slice(-1800));
	throw e;
} finally {
	await browser.close();
}
