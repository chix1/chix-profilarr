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
	// A fresh instance starts with the editable baseline rules.
	await page.getByRole('heading', { name: 'Chix – Adaptive Quality v1', exact: true }).waitFor();
	assert.equal(await page.getByLabel('Rule name').count(), 14);
	assert.ok(await button('Use baseline').isDisabled());
	await button('Add rule').click();
	await page.getByLabel('Target', { exact: true }).first().selectOption({ label: 'Economy' });
	await page.getByLabel('Value', { exact: true }).first().fill('Drama');
	await page.getByRole('switch', { name: /Enable profile changes for this instance/ }).click();
	await button('Save settings').click();
	await page.getByText('Settings saved', { exact: true }).waitFor();
	await button('Preview').first().click();
	await page.locator('article strong').filter({ hasText: 'Paper Moon Fixture' }).waitFor();
	await page.getByText('HD → Economy').waitFor();
	await button('Select eligible page').click();
	await button('Apply selected (1)').click();
	await page.getByText(/Paper Moon Fixture · assigned/).waitFor();
	await button('Refresh from Arr').click();
	await page.getByText('Economy → Economy').waitFor();
	assert.equal(await button('Subtitle Protection').count(), 0, 'Subtitle Protection is removed');
	assert.equal(await button('Inspect releases').count(), 0, 'replacement is removed');
	await button('Storage Overview').click();
	await page.getByRole('heading', { name: 'Storage Overview', exact: true }).waitFor();
	assert.equal(await page.getByText('Confirmed savings').count(), 0);
	// Sizes use human-readable decimal units: the 28 GB fixture file.
	await page.getByText('28 GB', { exact: true }).first().waitFor();
	const link = page.getByRole('link', { name: 'Chix-Profilarr · Unofficial · Source (AGPL-3.0)' });
	assert.equal(await link.count(), 1);
	assert.notEqual(
		await link.evaluate((e) => getComputedStyle(e).color),
		'rgb(0, 0, 0)',
		'attribution follows the theme'
	);
	await page.setViewportSize({ width: 390, height: 844 });
	await button('Activity').click();
	await page.getByText(/applied · Rule 1/).waitFor();
	console.log(
		'Verified rules, preview, one approved edit, read-only storage view, attribution and mobile activity.'
	);
	await page.setViewportSize({ width: 1500, height: 1000 });
	await button('Dynamic Profiles').click();
	await button('Tiers').click();
	await page.getByRole('heading', { name: 'Tiers', exact: true }).waitFor();
	await page
		.getByLabel('Quality Profile', { exact: true })
		.first()
		.selectOption({ label: 'Economy' });
	await button('Visual Class').click();
	await page.getByText(/0 of 136 verified/).waitFor();
	await button('Audience Class').click();
	await page.getByRole('heading', { name: 'Regional vote adjustment', exact: true }).waitFor();
	await button('Timing & stability').click();
	await page.getByRole('switch', { name: /Require stable recommendations/ }).waitFor();
	await button('Save settings').click();
	await page.getByText('Settings saved', { exact: true }).waitFor();
	await page.reload();
	await button('Tiers').click();
	assert.equal(
		(
			await page
				.getByLabel('Quality Profile', { exact: true })
				.first()
				.locator('option:checked')
				.textContent()
		)?.trim(),
		'Economy'
	);
	await button('Preview changes').click();
	await page.getByText(/nothing written to Arr/).waitFor();
	await page.getByText('Estimated target', { exact: false }).first().waitFor();
	await button('Why this profile').click();
	await page.getByRole('heading', { name: 'Rules in order', exact: true }).waitFor();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole('heading', { name: /^Visual Class · / }).waitFor();
	console.log(
		'Verified baseline rules, tier mapping, classification editors, preview and explanation.'
	);
} catch (e) {
	console.error((await page.locator('body').innerText()).slice(-1800));
	throw e;
} finally {
	await browser.close();
}
