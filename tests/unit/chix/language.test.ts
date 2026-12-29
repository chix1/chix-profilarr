import { assertEquals, assertThrows } from '@std/assert';
import { save } from '$lib/server/chix/store.ts';
import { temp } from './fixture.ts';
import { buildLanguageFormat, lowestScore, requireLanguage } from '$lib/server/chix/language.ts';
import {
	dubPattern,
	lacksAudio,
	refusedScore,
	spokenPattern,
	spokenScore,
	titlePattern
} from '$shared/chix/language.ts';
import { defaults, validate } from '$shared/chix/settings.ts';
import type { ArrQualityProfilePayload } from '$arr/types.ts';

const ids = () =>
	new Map([
		['Not Swedish', 2],
		['Swedish audio in the name', 9]
	]);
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
for (const arr of ['radarr', 'sonarr'] as const)
	Deno.test(`${arr} refuses every other language`, () => {
		const p = requireLanguage(profile(), arr, 'Swedish', ids());
		assertEquals(p.formatItems, [
			{ format: 1, name: 'A', score: 900000 },
			{ format: 2, name: 'Not Swedish', score: refusedScore },
			{ format: 9, name: 'Swedish audio in the name', score: spokenScore }
		]);
		assertEquals(p.language, { id: -1, name: 'Any' });
		// Both must hold: the language is another one, and the name mentions no dub.
		const specs = buildLanguageFormat('Swedish', arr).specifications;
		assertEquals(
			specs.map((s) => [s.negate, s.required]),
			[
				[true, true],
				[true, true]
			]
		);
		assertEquals(specs[0].fields[0].value, 14);
	});
Deno.test('names that say a Swedish dub is included', () => {
	const dub = new RegExp(dubPattern('Swedish')!, 'i');
	for (const name of [
		'WALL-E.2008.NORDiC.ENG.1080p.WEB-DL.H.264.DDP5.1-PiTBULL',
		'Toy.Story.2.1999.SWE.ENG.1080p.DNSP.WEB-DL.DDP5.1.H.264-X.mkv',
		'Film.1999.SWEDiSH.1080p.BluRay.x264-X',
		'DuckTales.S02.NORDiC.WEB-DL.AAC2.0.H.264-BONDE',
		'Film.1995.SCANDiC.DVDRip.x264-X',
		'Film (1999) Svenskt tal 1080p'
	])
		assertEquals(dub.test(name), true, name);
	for (const name of [
		'Film.2017.NORDiCSUBS.1080p.WEB-DL.H.264-X',
		'Film.2017.NORDiC.SUBS.1080p.WEB-DL.H.264-X',
		'Film.2017.1080p.WEB-DL.SweSub.H264-X',
		'Film.2017.ENG.SWE.SUBS.1080p-X',
		'Sweet.Home.2017.1080p.WEB-DL-X',
		'Film.2017.MULTi.1080p.BluRay-X'
	])
		assertEquals(dub.test(name), false, name);
});
Deno.test('arr never gets a profile without the refusal', () => {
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
		requireLanguage(p, arr, language, ids()).formatItems.find((f) => f.format === 3)?.score;
	assertEquals([score('radarr', 'Swedish'), score('sonarr', 'Swedish')], [0, 0]);
	assertEquals(score('radarr', ''), -999999);
});
Deno.test('unknown groups are accepted from 0 when that is turned on', () =>
	temp(() => {
		assertEquals(lowestScore(1, 200000), 200000);
		save(1, { ...structuredClone(defaults), unknownGroups: true }, {}, 0, true);
		assertEquals(
			[200000, 0, -50].map((n) => lowestScore(1, n)),
			[0, 0, -50]
		);
		return Promise.resolve();
	})
);
Deno.test('titles the metadata has in the wrong language', () => {
	const title = new RegExp(
		titlePattern('Tjuvarnas jul\n\nSöndagsparty med Filip & Fredrik\nHöök\n')!,
		'i'
	);
	for (const name of [
		'Tjuvarnas.jul.S01.1080p.WEB.h264-X',
		'Tjuvarnas Jul (2011) S01 720p',
		'Sondagsparty.med.Filip.och.Fredrik.S01E02.720p-X',
		'Söndagsparty med Filip & Fredrik S01',
		'Hook.2007.S01.DVDRip-X',
		'Höök S01 WEB'
	])
		assertEquals(title.test(name), true, name);
	for (const name of [
		'Hook.and.Ladder.2010.1080p-X',
		'Captain.Hook.S01.1080p-X',
		'Tjuvarnas.konung.S01'
	])
		assertEquals(title.test(name), false, name);
	assertEquals(titlePattern(' \n'), undefined);
	const specs = buildLanguageFormat('Swedish', 'sonarr', 'Tjuvarnas jul').specifications;
	assertEquals(specs.length, 3);
	assertEquals(
		specs.every((s) => s.negate && s.required),
		true
	);
});
Deno.test('names with spoken audio come before NORDiC alone', () => {
	const spoken = new RegExp(spokenPattern('Swedish')!, 'i');
	for (const name of [
		'Zootopia.2.2025.NORDiC.ENG.1080p.WEB-DL.H.264.DDP5.1.Atmos-X',
		'An.American.Tail.1986.NORDiC.ENG1080p.WEB-DL.H.264.DD5.1-X',
		'Film.1999.SWEDiSH.1080p.BluRay.x264-X',
		'Film.1999.SWE.ENG.1080p.WEB-DL-X'
	])
		assertEquals(spoken.test(name), true, name);
	for (const name of [
		'Zootopia.2.2025.NORDiC.1080p.WEB-DL.H.264.DDP5.1.Atmos-X',
		'Film.2017.NORDiC.ENG.SUBS.1080p.WEB-DL-X',
		'Film.2017.NORDiC.ENGLAND.1080p-X',
		'Film.2017.ENG.1080p-X'
	])
		assertEquals(spoken.test(name), false, name);
	assertEquals(spokenPattern('English'), undefined);
});
Deno.test('only fully marked files can lack a language', () => {
	for (const tracks of ['eng', 'eng/dan', 'en', 'fi/en/ja'])
		assertEquals(lacksAudio(tracks, 'Swedish'), true, tracks);
	for (const tracks of [undefined, '', 'und', 'eng/und', 'eng/swe', 'da/en/sv', 'eng/', 'sv-SE'])
		assertEquals(lacksAudio(tracks, 'Swedish'), false, String(tracks));
});
