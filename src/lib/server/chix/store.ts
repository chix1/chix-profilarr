import { db } from '$db/db.ts';
import { defaults, type Settings, type Secrets, validate } from '$shared/chix/settings.ts';
import { requireSecretForDestinationChange } from '$utils/secretDestination.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { baselineRules, kindOf } from '$shared/chix/baseline.ts';
import {
	tierKeys,
	upgradeClassification,
	type Classification,
	type Visual
} from '$shared/chix/classification.ts';
export class Problem extends Error {}
export function ensure(value: unknown, reason: string): asserts value {
	if (!value) throw new Problem(reason);
}
export function message(e: unknown) {
	return e instanceof Problem
		? e.message
		: 'Operation failed. Check service availability, credentials and mount permissions.';
}
export const hour = 3600000,
	day = 24 * hour;
export type Entry = {
	id: number;
	instance: number;
	item: number;
	title: string;
	kind: string;
	status: string;
	time: number;
	detail: string;
	previous: number | null;
	target: number | null;
	saved: number | null;
	payload: string | null;
};
export type Item = { id: number; title: string };
export function history(
	instance: number,
	item: Item,
	kind: string,
	status: string,
	detail: string,
	options: Partial<Entry> = {}
) {
	db.execute(
		`INSERT INTO chix_history(instance,item,title,kind,status,time,detail,previous,target,saved,payload) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
		instance,
		item.id,
		item.title,
		kind,
		status,
		Date.now(),
		detail,
		options.previous ?? null,
		options.target ?? null,
		options.saved ?? null,
		options.payload ?? null
	);
	return db.queryFirst<{ id: number }>('SELECT last_insert_rowid() as id')!.id;
}
export function finish(id: number, status: string, detail: string, saved?: number) {
	db.execute(
		'UPDATE chix_history SET status=?,detail=?,saved=? WHERE id=?',
		status,
		detail,
		saved ?? null,
		id
	);
}
export function state<T>(instance: number, key: string, fallback: T): T {
	const r = db.queryFirst<{ value: string }>(
		'SELECT value FROM chix_state WHERE instance=? AND key=?',
		instance,
		key
	);
	return r ? JSON.parse(r.value) : fallback;
}
export function put(instance: number, key: string, value: unknown) {
	db.execute(
		'INSERT OR REPLACE INTO chix_state VALUES(?,?,?)',
		instance,
		key,
		JSON.stringify(value)
	);
}
export function cached<T>(instance: number, key: string, minutes: number): T | undefined {
	const r = db.queryFirst<{ value: string }>(
		'SELECT value FROM chix_cache WHERE instance=? AND key=? AND time>?',
		instance,
		key,
		Date.now() - minutes * 60000
	);
	return r ? JSON.parse(r.value) : undefined;
}
export function cache(instance: number, key: string, value: unknown) {
	db.execute(
		'INSERT OR REPLACE INTO chix_cache VALUES(?,?,?,?)',
		instance,
		key,
		Date.now(),
		JSON.stringify(value)
	);
}
export const paused = () => state(0, 'paused', false);
export function settings(instance: number) {
	const r = db.queryFirst<{ config: string; secrets: string; revision: number }>(
		'SELECT * FROM chix_settings WHERE instance=?',
		instance
	);
	const stored = JSON.parse(r?.config ?? '{}');
	// Settings of removed features (Subtitle Protection, storage replacement) are dropped.
	for (const k of Object.keys(stored)) if (!Object.hasOwn(defaults, k)) delete stored[k];
	const config: Settings = { ...structuredClone(defaults), ...stored };
	if (stored.classification) config.classification = upgradeClassification(stored.classification);
	else {
		// First load of this version: seed the baseline without touching existing rules.
		migrate(instance, config.classification);
		let type: string | undefined;
		try {
			type = arrInstancesQueries.getById(instance)?.type;
		} catch {
			type = undefined;
		}
		if (!config.rules.length && !config.fallback && (type === 'radarr' || type === 'sonarr'))
			config.rules = baselineRules(kindOf(type));
	}
	const saved = JSON.parse(r?.secrets ?? '{}');
	const secrets: Secrets = { tmdb: saved.tmdb ?? '', tautulli: saved.tautulli ?? '' };
	return { config, secrets, revision: r?.revision ?? 0 };
}
/** Carries tier mappings, overrides, locks and verified keywords from the earlier adaptive page. */
function migrate(instance: number, c: Classification) {
	const old = state<{
		config: {
			mappings?: Record<string, number>;
			overrides?: Record<string, Visual>;
			locks?: Record<string, string>;
			keywords?: { name: string; id?: number; verified?: string }[];
		};
	} | null>(instance, 'adaptive:config', null)?.config;
	if (!old) return;
	for (const k of tierKeys) if (old.mappings?.[k]) c.tiers[k].profile = old.mappings[k];
	Object.assign(c.overrides, old.overrides ?? {});
	for (const [identity, tier] of Object.entries(old.locks ?? {})) {
		const id = old.mappings?.[tier];
		if (id) c.locks[identity] = id;
	}
	const ids = new Map((old.keywords ?? []).filter((k) => k.id).map((k) => [k.name, k]));
	for (const k of c.keywords) {
		const v = ids.get(k.name);
		if (v?.id && v.verified) Object.assign(k, { id: v.id, verified: v.verified });
	}
}
export function save(
	instance: number,
	s: Settings,
	submitted: Partial<Secrets>,
	revision: number,
	confirmed: boolean
) {
	ensure(validate(s), 'Invalid configuration. Check rules, thresholds, schedule and mappings.');
	const old = settings(instance);
	ensure(old.revision === revision, 'Settings changed elsewhere. Reload before saving.');
	ensure(confirmed || !s.enabled, 'Confirm the new settings before enabling automation.');
	for (const k of ['tautulli', 'tmdb'] as const) {
		const err = requireSecretForDestinationChange({
			destinationChanged: k !== 'tmdb' && old.config[`${k}Url`] !== s[`${k}Url`] && !!s[`${k}Url`],
			storedSecret: old.secrets[k],
			submittedSecret: submitted[k],
			secretLabel: 'API key',
			destinationLabel: k + ' URL'
		});
		if (err) throw new Problem(err);
		if (submitted[k]?.trim()) old.secrets[k] = submitted[k]!.trim();
		if (k !== 'tmdb' && !s[`${k}Url`]) old.secrets[k] = '';
	}
	db.execute(
		'INSERT OR REPLACE INTO chix_settings VALUES(?,?,?,?)',
		instance,
		JSON.stringify(s),
		JSON.stringify(old.secrets),
		revision + 1
	);
	// TMDb metadata survives edits: classification and rules are evaluated locally.
	db.execute("DELETE FROM chix_cache WHERE instance=? AND key NOT LIKE 'tmdb%'", instance);
	// The next check evaluates with the new settings instead of waiting out the old interval.
	put(instance, 'control:nextFull', 0);
	put(instance, 'nextAutomation', 0);
	history(
		instance,
		{ id: 0, title: 'Settings' },
		'configuration',
		'saved',
		`Revision ${revision + 1}`
	);
}
const running = new Set<number>();
export async function exclusive<T>(id: number, run: () => Promise<T>) {
	ensure(!running.has(id), 'An operation is already running on this instance.');
	running.add(id);
	try {
		return await run();
	} finally {
		running.delete(id);
	}
}
/** Marks profile changes for newly added titles, which do not use up the daily limit. */
export const newTitle = 'New title · ';
export function budget(id: number, kind: string) {
	return db.queryFirst<{ n: number }>(
		'SELECT COUNT(*) n FROM chix_history WHERE instance=? AND kind=? AND time>? AND detail NOT LIKE ?',
		id,
		kind,
		Date.now() - day,
		newTitle + '%'
	)!.n;
}
export function writable(_instance: number, s: Settings) {
	ensure(!paused() && s.enabled, 'Automation paused or instance excluded.');
}
