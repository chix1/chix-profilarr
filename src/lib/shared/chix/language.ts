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
