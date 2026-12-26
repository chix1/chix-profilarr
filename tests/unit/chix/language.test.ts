import { assertEquals, assertThrows } from '@std/assert';
import { buildLanguageFormat, requireLanguage } from '$lib/server/chix/language.ts';
import { refusedScore } from '$shared/chix/language.ts';
import { defaults, validate } from '$shared/chix/settings.ts';
import type { ArrQualityProfilePayload } from '$arr/types.ts';

const profile = () =>
	({
		name: 'P',
		items: [],
		language: { id: -1, name: 'Any' },
		formatItems: [
			{ format: 1, name: 'A', score: 900000 },
			{ format: 2, name: 'Not Swedish', score: 0 }
		]
	}) as unknown as ArrQualityProfilePayload;

Deno.test('no language leaves the profile as it is', () => {
	const p = profile();
	assertEquals(requireLanguage(p, 'radarr', '', new Map()), p);
});
Deno.test('radarr gets the language on the profile', () => {
	const p = requireLanguage(profile(), 'radarr', 'Swedish', new Map());
	assertEquals(p.language, { id: 14, name: 'Swedish' });
	assertEquals(p.formatItems, profile().formatItems);
});
Deno.test('sonarr refuses every other language', () => {
	const p = requireLanguage(profile(), 'sonarr', 'Swedish', new Map([['Not Swedish', 2]]));
	assertEquals(p.formatItems, [
		{ format: 1, name: 'A', score: 900000 },
		{ format: 2, name: 'Not Swedish', score: refusedScore }
	]);
	const [spec] = buildLanguageFormat('Swedish').specifications;
	assertEquals([spec.negate, spec.fields[0].value], [true, 14]);
});
Deno.test('sonarr never gets a profile without the refusal', () => {
	assertThrows(() => requireLanguage(profile(), 'sonarr', 'Swedish', new Map()));
});
Deno.test('only known languages are saved', () => {
	assertEquals(validate({ ...defaults, language: 'Swedish' }), true);
	assertEquals(validate({ ...defaults, language: 'Klingon' }), false);
});
Deno.test('formats that refuse dubs are ignored', () => {
	const p = profile();
	p.formatItems.push({ format: 3, name: 'Not Original or English', score: -999999 });
	const score = (arr: 'radarr' | 'sonarr', language: string) =>
		requireLanguage(p, arr, language, new Map([['Not Swedish', 2]])).formatItems.find(
			(f) => f.format === 3
		)?.score;
	assertEquals([score('radarr', 'Swedish'), score('sonarr', 'Swedish')], [0, 0]);
	assertEquals(score('radarr', ''), -999999);
});
