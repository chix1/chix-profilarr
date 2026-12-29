/** Languages an instance can be limited to. The names are the ones Radarr and Sonarr use. */
export const requirable = [
	'Swedish',
	'Danish',
	'Dutch',
	'English',
	'Finnish',
	'French',
	'German',
	'Icelandic',
	'Italian',
	'Japanese',
	'Korean',
	'Norwegian',
	'Polish',
	'Spanish'
];
/** Low enough that no other formats can bring a release back above a profile's minimum. */
export const refusedScore = -9_999_999;
/** Formats that refuse dubs, such as "Not Original or English". They do not fit a language limit. */
export const refusesDubs = (format: string) => /^not original\b/i.test(format);
export const languageFormat = (language: string) => `Not ${language}`;

const nordic = 'nordic|scandic|scandinavian';
const marks: Record<string, string> = {
	Swedish: `swe|swedish|svenskt?[ ._-]+tal|${nordic}`,
	Danish: `dan|danish|${nordic}`,
	Norwegian: `nor|norwegian|${nordic}`,
	Finnish: `fin|finnish|${nordic}`
};
/**
 * Release names that say a dub is included, such as NORDiC or SWE.ENG, which Radarr and Sonarr
 * read as English. NORDiC can also mean subtitles only, but refusing it hides most old dubs.
 */
export const dubPattern = (language: string) =>
	marks[language] ? `(?<![a-z])(${marks[language]})(?![a-z])(?![ ._-]*subs?(?![a-z]))` : undefined;

const letters: Record<string, string> = {
	å: '(å|aa?)',
	ä: '(ä|ae?)',
	æ: '(æ|ae?)',
	ö: '(ö|oe?)',
	ø: '(ø|oe?)',
	é: '[ée]',
	ü: '(ü|ue?)'
};
/**
 * Matches releases of the given titles, one per line. A year, season or episode must follow, so
 * that a short title does not match longer ones.
 */
export function titlePattern(titles: string) {
	const names = titles
		.split('\n')
		.map((title) =>
			title
				.normalize('NFC')
				.toLowerCase()
				.replaceAll('&', ' och ')
				.split(/[^\p{L}\p{N}]+/u)
				.filter(Boolean)
				.map((word) =>
					word === 'och' ? '(och|and|&)' : [...word].map((c) => letters[c] ?? c).join('')
				)
				.join('[^a-z0-9]+')
		)
		.filter(Boolean);
	if (!names.length) return undefined;
	return `^(${names.join('|')})[^a-z0-9]+((19|20)\\d\\d|s\\d\\d|\\d+x\\d\\d|season|complete)`;
}

const spoken: Record<string, string> = {
	Swedish: 'swe|swedish|svenskt?[ ._-]+tal',
	Danish: 'dan|danish',
	Norwegian: 'nor|norwegian',
	Finnish: 'fin|finnish'
};
/**
 * Names that point to spoken audio. NORDiC alone is often subtitles only, while NORDiC.ENG says
 * that English comes besides the Nordic dubs.
 */
export const spokenPattern = (language: string) =>
	spoken[language]
		? `(?<![a-z])(${spoken[language]}|(${nordic})[ ._-]+eng|eng[ ._-]+(${nordic}))(?![a-z])(?![ ._-]*subs?(?![a-z]))`
		: undefined;
export const spokenFormat = (language: string) => `${language} audio in the name`;
/** Enough to come before a slightly better release, but not to lift a refused one. */
export const spokenScore = 100_000;
/** The formats a language limit adds to every profile, with their scores. */
export const limitFormats = (language: string) =>
	language
		? [
				{ name: languageFormat(language), score: refusedScore },
				...(spokenPattern(language) ? [{ name: spokenFormat(language), score: spokenScore }] : [])
			]
		: [];

/** How files mark their audio tracks. Arr shows either the long or the short codes. */
const codes: Record<string, string[]> = {
	Swedish: ['swe', 'sv'],
	Danish: ['dan', 'da'],
	Dutch: ['dut', 'nld', 'nl'],
	English: ['eng', 'en'],
	Finnish: ['fin', 'fi'],
	French: ['fre', 'fra', 'fr'],
	German: ['ger', 'deu', 'de'],
	Icelandic: ['ice', 'isl', 'is'],
	Italian: ['ita', 'it'],
	Japanese: ['jpn', 'ja'],
	Korean: ['kor', 'ko'],
	Norwegian: ['nor', 'nob', 'nno', 'no', 'nb', 'nn'],
	Polish: ['pol', 'pl'],
	Spanish: ['spa', 'es']
};
/** True only when every audio track is marked, and none with the language. */
export function lacksAudio(tracks: string | undefined, language: string) {
	const marked = (tracks ?? '')
		.toLowerCase()
		.split(/[/,]/)
		.map((t) => t.trim().split('-')[0]);
	if (!codes[language] || marked.some((t) => !/^[a-z]{2,3}$/.test(t))) return false;
	if (marked.some((t) => ['und', 'mul', 'mis', 'zxx'].includes(t))) return false;
	return !marked.some((t) => codes[language].includes(t));
}
