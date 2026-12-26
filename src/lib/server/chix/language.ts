import type { BaseArrClient } from '$arr/base.ts';
import type { ArrCustomFormat, ArrQualityProfilePayload } from '$arr/types.ts';
import { getLanguage, getLanguageForProfile, type SyncArrType } from '$sync/mappings.ts';
import { languageFormat, refusedScore, refusesDubs } from '$shared/chix/language.ts';
import { settings } from './store.ts';

/** The only language this instance may download, or '' to follow the quality profiles. */
export const requiredLanguage = (instance: number) => settings(instance).config.language;

/** Sonarr profiles have no language, so a custom format refuses everything else. */
export function buildLanguageFormat(language: string): ArrCustomFormat {
	return {
		name: languageFormat(language),
		includeCustomFormatWhenRenaming: false,
		specifications: [
			{
				name: languageFormat(language),
				implementation: 'LanguageSpecification',
				negate: true,
				required: true,
				fields: [{ name: 'value', value: getLanguage(language, 'sonarr').id }]
			}
		]
	};
}

/** Creates the custom format in Sonarr, or corrects it. Must run before profiles are sent. */
export async function syncLanguageFormat(
	client: BaseArrClient,
	arrType: SyncArrType,
	language: string,
	formatIds: Map<string, number>
) {
	if (!language || arrType !== 'sonarr') return;
	const format = buildLanguageFormat(language);
	const id = formatIds.get(format.name);
	if (id !== undefined) await client.updateCustomFormat(id, { ...format, id });
	else formatIds.set(format.name, (await client.createCustomFormat(format)).id!);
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
	if (arrType === 'radarr')
		return { ...profile, formatItems, language: getLanguageForProfile(language, arrType) };
	const name = languageFormat(language);
	const format = formatIds.get(name);
	// Never send a profile that would let the wrong language through.
	if (format === undefined) throw new Error(`Custom format "${name}" is missing in Sonarr`);
	return {
		...profile,
		formatItems: [
			...formatItems.filter((f) => f.format !== format),
			{ format, name, score: refusedScore }
		]
	};
}
