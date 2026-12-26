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
