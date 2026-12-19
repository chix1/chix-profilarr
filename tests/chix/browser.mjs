import { readFile, writeFile } from 'node:fs/promises';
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
	// Audio-only RIFF header in a disposable probe fixture. No encoding or real media.
	const media = process.env.CHIX_MEDIA;
	assert.equal(media, process.env.RUNNER_TEMP + '/chix-media');
	const stub = Buffer.from(
		'524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000',
		'hex'
	);
	const subtitle = '1\n00:00:00,000 --> 00:00:01,000\nHej!\n';
	const create = (name, data) => writeFile(media + '/' + name, data, { flag: 'wx' });
	await create('Movie.mkv', stub);
	await create('Movie.sv.srt', subtitle);
	await button('Back up library').click();
	await page.getByText('Movie.sv.srt', { exact: true }).waitFor();
	await create('Imported.mkv', stub);
	await button('Restore').click();
	await page.getByText('Restored. Check timing in Activity.', { exact: true }).waitFor();
	assert.equal(await readFile(media + '/Imported.sv.srt', 'utf8'), subtitle);
	console.log('Verified mounted subtitle backup, ffprobe and renamed sidecar restore.');
	await button('Storage Overview').click();
	await page.getByText('Confirmed savings').waitFor();
	await page.setViewportSize({ width: 390, height: 844 });
	await button('Activity').click();
	await page.getByText(/applied · Rule 1/).waitFor();
	console.log(
		'Verified rules, preview, candidate inspection, one approved edit, backup and storage views, and mobile activity.'
	);
	await page.setViewportSize({ width: 1500, height: 1000 });
	await button('Dynamic Profiles').click();
	await button('Tiers').click();
	await page.getByRole('heading', { name: 'Tiers', exact: true }).waitFor();
	await page.getByLabel('Quality Profile', { exact: true }).first().selectOption({ label: 'Economy' });
	await button('Visual Class').click();
	await page.getByText(/0 of 148 verified/).waitFor();
	await button('Audience Class').click();
	await page.getByRole('heading', { name: 'Regional vote adjustment', exact: true }).waitFor();
	await button('Timing & stability').click();
	await page.getByRole('switch', { name: /Require stable recommendations/ }).waitFor();
	await button('Save settings').click();
	await page.getByText('Settings saved', { exact: true }).waitFor();
	await page.reload();
	await button('Tiers').click();
	assert.equal(
		await page.getByLabel('Quality Profile', { exact: true }).first().locator('option:checked').textContent(),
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
