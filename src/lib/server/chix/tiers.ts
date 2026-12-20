// Resolves each tier's default Quality Profile from a linked database and keeps the
// stable Arr profile ID once found. Never substitutes another profile.
import { databaseInstancesQueries } from '$db/queries/databaseInstances.ts';
import { arrSyncQueries } from '$db/queries/arrSync.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { save, settings } from './store.ts';
import {
	databases,
	repositoryOf,
	tierKeys,
	type Classification,
	type TierKey
} from '$shared/chix/classification.ts';

export type TierStatus = {
	/** mapped: a profile ID is set and exists; default: resolved from the database source. */
	state: 'mapped' | 'default' | 'missing-database' | 'missing-profile' | 'gone' | 'unmapped';
	label: string;
	profile?: number;
};
type Profile = { id: number; name: string };
type Sources = { databases: { id: number; repository: string }[]; selections: Set<string> };
function sources(instance: number): Sources {
	try {
		return {
			databases: databaseInstancesQueries
				.getAll()
				.filter((d) => d.enabled)
				.map((d) => ({ id: d.id, repository: repositoryOf(d.repository_url) })),
			selections: new Set(
				arrSyncQueries
					.getQualityProfilesSync(instance)
					.selections.map((s) => `${s.databaseId}\n${s.profileName}`)
			)
		};
	} catch {
		return { databases: [], selections: new Set() };
	}
}
function lookup(c: Classification, key: TierKey, profiles: Profile[], src: Sources): TierStatus {
	const source = c.tiers[key].source;
	if (!source) return { state: 'unmapped', label: 'Not mapped' };
	const db = databases[source.database];
	const linked = src.databases.filter((d) =>
		(db.repositories as readonly string[]).includes(d.repository)
	);
	const label = `${db.name} · ${source.profile}`;
	if (!linked.length) return { state: 'missing-database', label: `Missing database · ${label}` };
	// The exact name must be selected for sync from that database and present in Arr.
	const selected = linked.some((d) => src.selections.has(`${d.id}\n${source.profile}`));
	const found = profiles.filter((p) => p.name === source.profile);
	if (!selected || found.length !== 1)
		return { state: 'missing-profile', label: `Missing quality profile · ${label}` };
	return { state: 'default', label, profile: found[0].id };
}
/**
 * Status for every tier and the mapping to use. A tier with an existing profile ID keeps
 * it. An unmapped tier, or one whose profile was deleted in Arr, uses its default source.
 */
export function resolveTiers(instance: number, c: Classification, profiles: Profile[]) {
	const src = sources(instance);
	const status: Partial<Record<TierKey, TierStatus>> = {};
	const resolved: Partial<Record<TierKey, number>> = {};
	// Only the tiers this instance serves: movie tiers for Radarr, TV tiers for Sonarr.
	let type: string | undefined;
	try {
		type = arrInstancesQueries.getById(instance)?.type;
	} catch {
		type = undefined;
	}
	const prefix = type === 'sonarr' ? 'tv_' : type === 'radarr' ? 'movie_' : '';
	for (const key of tierKeys.filter((k) => k.startsWith(prefix))) {
		const id = c.tiers[key].profile;
		const own = profiles.find((p) => p.id === id);
		if (id > 0 && own) {
			status[key] = { state: 'mapped', label: own.name, profile: id };
			continue;
		}
		const found = lookup(c, key, profiles, src);
		if (found.profile) resolved[key] = found.profile;
		status[key] =
			id > 0 && !found.profile
				? { state: 'gone', label: `Mapped profile #${id} no longer exists` }
				: found;
	}
	return { status, resolved };
}
/** The classification with resolved defaults applied, for evaluation. Does not persist. */
export function effective(instance: number, c: Classification, profiles: Profile[]) {
	const { resolved } = resolveTiers(instance, c, profiles);
	if (!Object.keys(resolved).length) return c;
	const out = structuredClone(c);
	for (const [k, id] of Object.entries(resolved)) out.tiers[k as TierKey].profile = id;
	return out;
}
/** Stores resolved default mappings as stable profile IDs. Returns true when saved. */
export function persistTiers(instance: number, profiles: Profile[]) {
	const { config, revision } = settings(instance);
	const { resolved } = resolveTiers(instance, config.classification, profiles);
	const keys = Object.keys(resolved) as TierKey[];
	if (!keys.length) return false;
	for (const k of keys) config.classification.tiers[k].profile = resolved[k]!;
	save(instance, config, {}, revision, true);
	return true;
}
