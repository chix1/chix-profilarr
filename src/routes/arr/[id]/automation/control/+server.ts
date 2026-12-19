import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { db } from '$db/db.ts';
import { dashboard, summarize } from '$lib/server/chix/dashboard.ts';
import {
	settings,
	exclusive,
	ensure,
	save,
	paused,
	message,
	put,
	history,
	finish,
	type Entry
} from '$lib/server/chix/store.ts';
import { library, connect } from '$lib/server/chix/library.ts';
import { preview, assign, type Approval } from '$lib/server/chix/profiles.ts';
import { enrich } from '$lib/server/chix/providers.ts';
import { scan } from '$lib/server/chix/protection.ts';
import { prune, restore, type Version } from '$lib/server/chix/subtitles.ts';
import { roots } from '$lib/server/chix/files.ts';
import { Bazarr } from '$lib/server/chix/bazarr.ts';
import { search, replace, limit } from '$lib/server/chix/replacement.ts';
import { scheduleChix } from '$jobs/chixSchedule.ts';
import { validate } from '$shared/chix/settings.ts';
import {
	adaptiveSettings,
	saveAdaptive,
	adaptivePreview,
	adaptiveSummary
} from '$lib/server/chix/adaptive.ts';
import { adaptiveMetadata, verifyCatalog } from '$lib/server/chix/adaptive-metadata.ts';
import { validateAdaptive, baseline } from '$shared/chix/adaptive-config.ts';
import { state } from '$lib/server/chix/store.ts';

export const POST: RequestHandler = async ({ request, params, url }) => {
	if (
		request.headers.get('origin') !== url.origin ||
		request.headers.get('x-chix') !== '1' ||
		!request.headers.get('content-type')?.startsWith('application/json')
	)
		return new Response(null, { status: 403 });
	try {
		const id = Number(params.id),
			a = arrInstancesQueries.getById(id);
		ensure(a && ['radarr', 'sonarr'].includes(a.type), 'Invalid instance.');
		const raw = await request.text();
		ensure(raw.length < 1000000, 'Selection too large.');
		const body = JSON.parse(raw);
		const { action, revision, item, season, confirmed } = body;
		const result = (notice = '', data: Record<string, unknown> = {}) =>
			json(
				{
					notice,
					panel: dashboard(
						id,
						String(body.term ?? '').slice(0, 180),
						Math.min(1e7, Math.max(0, Number(body.offset) || 0))
					),
					...data
				},
				{ headers: { 'cache-control': 'no-store' } }
			);
		if (action === 'status') return result();
		if (action === 'pause') {
			ensure(confirmed === true && typeof body.pause === 'boolean', 'Confirmation required.');
			put(0, 'paused', body.pause);
			history(
				id,
				{ id: 0, title: 'All instances' },
				'automation',
				body.pause ? 'paused' : 'resumed',
				'Global automation switch'
			);
			return result(body.pause ? 'Paused across all instances' : 'Schedules resumed');
		}
		return await exclusive(id, async () => {
			const { config: s, secrets, revision: current } = settings(id);
			if (typeof action === 'string' && action.startsWith('adaptive-')) {
				const saved = adaptiveSettings(id);
				if (action === 'adaptive-apply-lock') {
					ensure(confirmed === true, 'Confirm the selected locked profile assignment.');
					ensure(body.adaptiveRevision === saved.revision, 'Settings changed. Reload first.');
					const client = connect(a);
					try {
						const lib = await library(a, client, s, true, Number(body.item));
						const title = lib.items.find((t) => t.id === Number(body.item));
						ensure(title, 'Unknown title');
						const key = saved.config.locks[title.external];
						const target = key ? saved.config.mappings[key] : undefined;
						ensure(target, 'Save a mapped profile lock first.');
						const changes = await assign(
							a,
							client,
							s,
							lib,
							[{ id: title.id, external: title.external, current: title.current, target }],
							true
						);
						return json({ notice: changes.join(' · ') });
					} finally {
						client.close();
					}
				}
				if (
					action === 'adaptive-save' ||
					action === 'adaptive-reset' ||
					action === 'adaptive-duplicate'
				) {
					ensure(
						body.adaptiveRevision === saved.revision,
						'Adaptive settings changed. Reload first.'
					);
					let draft = body.adaptive;
					if (action === 'adaptive-reset')
						draft = {
							...baseline(),
							mappings: saved.config.mappings,
							locks: saved.config.locks,
							overrides: saved.config.overrides
						};
					ensure(validateAdaptive(draft), 'Invalid adaptive configuration.');
					ensure(!draft.automatic || confirmed === true, 'Confirm automatic profile application.');
					if (action === 'adaptive-duplicate') {
						const copies = state<unknown[]>(id, 'adaptive:copies', []);
						put(id, 'adaptive:copies', [...copies.slice(-19), saved]);
						draft = { ...draft, name: draft.name + ' (copy)', automatic: false };
					}
					saveAdaptive(id, draft, saved.revision);
					scheduleChix(id);
					return json({ saved: adaptiveSettings(id), copies: state(id, 'adaptive:copies', []) });
				}
				if (action === 'adaptive-catalog') {
					ensure(
						body.adaptiveRevision === saved.revision,
						'Adaptive settings changed. Reload first.'
					);
					const config = await verifyCatalog(id, saved.config);
					saveAdaptive(id, config, saved.revision);
					return json({ saved: adaptiveSettings(id) });
				}
				if (action === 'adaptive-preview') {
					const draft = body.adaptive ?? saved.config;
					ensure(validateAdaptive(draft), 'Invalid adaptive configuration.');
					const client = connect(a);
					try {
						const lib = await library(a, client, s, body.fresh === true);
						const metadata = await adaptiveMetadata(
							id,
							lib.items,
							draft,
							body.force === true,
							Number(body.item) || undefined
						);
						const persist = JSON.stringify(draft) === JSON.stringify(saved.config);
						const rows = adaptivePreview(id, lib, draft, metadata, persist);
						return json({
							rows,
							summary: adaptiveSummary(rows),
							profiles: lib.profiles.map((p) => ({ id: p.id, name: p.name })),
							progress: state(id, 'adaptive:progress', {})
						});
					} finally {
						client.close();
					}
				}
				return json({
					saved,
					progress: state(id, 'adaptive:progress', {}),
					copies: state(id, 'adaptive:copies', [])
				});
			}
			ensure(current === revision, 'Settings changed. Reload this page.');
			if (action === 'save') {
				save(id, body.config, body.keys ?? {}, revision, confirmed === true);
				scheduleChix(id);
				return result('Settings saved');
			}
			if (action === 'bazarr') {
				await new Bazarr(s, secrets.bazarr).test();
				return result('Bazarr connected');
			}
			const safe = ['profiles', 'preview', 'search'].includes(action);
			ensure(safe || confirmed === true, 'Confirmation required.');
			ensure(safe || !paused(), 'Automation paused.');
			if (action === 'lock') {
				ensure(Number.isSafeInteger(item) && item > 0, 'Invalid title.');
				s.locked = s.locked.includes(item)
					? s.locked.filter((i) => i !== item)
					: [...s.locked, item];
				save(id, s, {}, revision, true);
				return result(s.locked.includes(item) ? 'Locked' : 'Unlocked');
			}
			if (action === 'dismiss') {
				const row = db.queryFirst<Entry>(
					"SELECT * FROM chix_history WHERE instance=? AND id=? AND status IN ('pending','uncertain','submitted')",
					id,
					body.log
				);
				ensure(row, 'No open action.');
				finish(row.id, 'dismissed', 'Manually acknowledged after checking Arr.');
				return result('Slot released');
			}
			if (action === 'pin') {
				db.execute(
					"UPDATE chix_versions SET pinned=1,origin='manual' WHERE instance=? AND id=?",
					id,
					body.version
				);
				return result('Version marked as manually corrected');
			}
			if (action === 'prune')
				return result(`Removed ${await prune(id, s, await roots())} old versions`);
			const client = connect(a);
			try {
				if (action === 'profiles')
					return result('', {
						profiles: (await client.getQualityProfiles()).map((p) => ({ id: p.id, name: p.name }))
					});
				if (action === 'preview') {
					const draft = body.config ?? s;
					ensure(validate(draft), 'Complete the rules and settings before preview.');
					const lib = await library(a, client, s, body.fresh === true);
					if (adaptiveSettings(id).config.enabled) {
						const c = adaptiveSettings(id).config;
						adaptivePreview(id, lib, c, await adaptiveMetadata(id, lib.items, c), true);
					} else await enrich(id, lib.items, s, secrets);
					summarize(id, lib);
					return result(`${lib.items.length} titles reviewed`, {
						rows: preview(id, lib, draft),
						profiles: lib.profiles.map((p) => ({ id: p.id, name: p.name })),
						time: lib.time
					});
				}
				if (action === 'backup') {
					const lib = await library(a, client, s, true);
					const report = await scan(id, s, lib, true);
					summarize(id, lib);
					return result(`${report.files} media files checked · ${report.failures} failed`);
				}
				if (action === 'restore') {
					const v = db.queryFirst<Version>(
						'SELECT * FROM chix_versions WHERE instance=? AND id=?',
						id,
						body.version
					);
					ensure(v, 'Version missing.');
					const old = JSON.parse(v.media);
					const lib = await library(a, client, s, true, old.item);
					const file = lib.items[0]?.files.find((f) => f.identity === v.identity);
					ensure(file, 'Matching media no longer available.');
					try {
						await restore(
							id,
							s,
							await roots(),
							file,
							v,
							s.bazarrUrl ? new Bazarr(s, secrets.bazarr) : undefined,
							true
						);
						return result('Restored. Check timing in Activity.');
					} catch (e) {
						history(id, lib.items[0], 'restore', 'failed', message(e));
						throw e;
					}
				}
				if (action === 'apply' || action === 'override') {
					const choices: Approval[] = body.choices;
					ensure(
						Array.isArray(choices) &&
							choices.length > 0 &&
							choices.length <= s.perRun &&
							(action !== 'override' || choices.length === 1),
						'Invalid selection or run limit.'
					);
					const lib = await library(a, client, s, true);
					if (action === 'apply') {
						const c = adaptiveSettings(id).config;
						if (c.enabled)
							adaptivePreview(id, lib, c, await adaptiveMetadata(id, lib.items, c), true);
						else await enrich(id, lib.items, s, secrets);
					}
					const changes = await assign(a, client, s, lib, choices, action === 'override');
					return result(changes.slice(0, 10).join(' · ') || 'No changes');
				}
				ensure(Number.isSafeInteger(item) && item > 0, 'Select a title.');
				if (action === 'search') {
					const lib = await library(a, client, s, true, item),
						t = lib.items[0];
					ensure(t.id === item, 'Invalid title.');
					const p = lib.profiles.find((p) => p.id === t.current);
					ensure(p, 'Unknown current profile.');
					const { offers, reasons } = await search(id, client, t, p, s, season);
					return result(`${offers.length} eligible releases`, {
						offers: offers.slice(0, 30).map((o) => o.offer),
						reasons,
						blocked: limit(id, t, s)
					});
				}
				if (action === 'replace') {
					ensure(
						typeof body.token === 'string' && body.token.length === 64,
						'Select an approved candidate.'
					);
					await replace(a, client, s, item, season, body.token);
					return result('Submitted to Arr. Import pending.');
				}
				return new Response(null, { status: 400 });
			} finally {
				client.close();
			}
		});
	} catch (e) {
		return json({ error: message(e) }, { status: 400 });
	}
};
