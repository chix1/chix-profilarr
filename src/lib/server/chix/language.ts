import type { BaseArrClient } from '$arr/base.ts';
import type { ArrCustomFormat, ArrQualityProfilePayload } from '$arr/types.ts';
import { getLanguage, getLanguageForProfile, type SyncArrType } from '$sync/mappings.ts';
import {
	dubPattern,
	languageFormat,
	limitFormats,
	refusesDubs,
	spokenFormat,
	spokenPattern,
	titlePattern
} from '$shared/chix/language.ts';
import { settings } from './store.ts';

/** The only language this instance may download, or '' to follow the quality profiles. */
export const requiredLanguage = (instance: number) => settings(instance).config.language;

/** Titles in that language that the metadata calls something else. */
export const nativeTitles = (instance: number) => settings(instance).config.nativeTitles;

/**
 * The lowest score a profile accepts on this instance. Releases from groups no format knows
 * score about 0, which most profiles refuse. Unwanted formats still end up below 0.
 */
export const lowestScore = (instance: number, profileMinimum: number) =>
	settings(instance).config.unknownGroups ? Math.min(profileMinimum, 0) : profileMinimum;

/**
 * A custom format that refuses everything else. Radarr's own profile language is not used,
 * because it also refuses dubs whose names only say NORDiC or SWE.ENG.
 */
export function buildLanguageFormat(
	language: string,
	arrType: SyncArrType,
	titles = ''
): ArrCustomFormat {
	const names = [
		[`No ${language} dub in the name`, dubPattern(language)],
		[`Not a title known to be ${language}`, titlePattern(titles)]
	];
	return {
		name: languageFormat(language),
		includeCustomFormatWhenRenaming: false,
		specifications: [
			{
				name: languageFormat(language),
				implementation: 'LanguageSpecification',
				negate: true,
				required: true,
				fields: [{ name: 'value', value: getLanguage(language, arrType).id }]
			},
			...names
				.filter(([, pattern]) => pattern)
				.map(([name, pattern]) => ({
					name: name!,
					implementation: 'ReleaseTitleSpecification',
					negate: true,
					required: true,
					fields: [{ name: 'value', value: pattern }]
				}))
		]
	};
}

/** A custom format that ranks names with spoken audio before NORDiC alone. */
export function buildSpokenFormat(language: string): ArrCustomFormat | undefined {
	const pattern = spokenPattern(language);
	if (!pattern) return undefined;
	const name = spokenFormat(language);
	return {
		name,
		includeCustomFormatWhenRenaming: false,
		specifications: [
			{
				name,
				implementation: 'ReleaseTitleSpecification',
				negate: false,
				required: true,
				fields: [{ name: 'value', value: pattern }]
			}
		]
	};
}

/** Creates the custom formats in Arr, or corrects them. Must run before profiles are sent. */
export async function syncLanguageFormat(
	client: BaseArrClient,
	arrType: SyncArrType,
	language: string,
	formatIds: Map<string, number>,
	titles: string
) {
	if (!language) return;
	const formats = [buildLanguageFormat(language, arrType, titles), buildSpokenFormat(language)];
	for (const format of formats) {
		if (!format) continue;
		const id = formatIds.get(format.name);
		if (id !== undefined) await client.updateCustomFormat(id, { ...format, id });
		else formatIds.set(format.name, (await client.createCustomFormat(format)).id!);
	}
}

/**
 * Limits a profile to one language on this instance only. The profile in Profilarr is shared
 * by all instances and stays as it is.
 */
export function requireLanguage(
	profile: ArrQualityProfilePayload,
	arrType: SyncArrType,
	language: string,
	formatIds: Map<string, number>
): ArrQualityProfilePayload {
	if (!language) return profile;
	const formatItems = profile.formatItems.map((f) =>
		refusesDubs(f.name) ? { ...f, score: 0 } : f
	);
	const added = limitFormats(language).map(({ name, score }) => {
		const format = formatIds.get(name);
		// Never send a profile that would let the wrong language through.
		if (format === undefined) throw new Error(`Custom format "${name}" is missing`);
		return { format, name, score };
	});
	return {
		...profile,
		...(arrType === 'radarr' && { language: getLanguageForProfile('any', arrType) }),
		formatItems: [...formatItems.filter((f) => !added.some((x) => x.format === f.format)), ...added]
	};
}
