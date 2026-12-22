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
import { preview, assign, summary, type Approval } from '$lib/server/chix/profiles.ts';
import { enrich } from '$lib/server/chix/providers.ts';
import { scheduleChix } from '$jobs/chixSchedule.ts';
import { validate, type Settings } from '$shared/chix/settings.ts';
import { verifyCatalog } from '$lib/server/chix/metadata.ts';
import { classifyLibrary, identityOf } from '$lib/server/chix/classification.ts';
import { explain } from '$shared/chix/rules.ts';
import { visuals, type Visual } from '$shared/chix/classification.ts';
import { state } from '$lib/server/chix/store.ts';
import { effective, persistTiers, resolveTiers } from '$lib/server/chix/tiers.ts';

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
		const { action, revision, item, confirmed } = body;
		const result = (notice = '', data: Record<string, unknown> = {}) =>
			json(
				{
					notice,
					panel: dashboard(id),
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
			ensure(current === revision, 'Settings changed. Reload this page.');
			if (action === 'save') {
				save(id, body.config, body.keys ?? {}, revision, confirmed === true);
				scheduleChix(id);
				return result('Settings saved');
			}
			if (action === 'snapshot') {
				const name =
					String(body.name ?? '')
						.trim()
						.slice(0, 100) || 'Copy';
				const copies = state<unknown[]>(id, 'dynamic:copies', []);
				put(id, 'dynamic:copies', [
					...copies.slice(-19),
					{ name, time: Date.now(), rules: s.rules, classification: s.classification }
				]);
				return result(`Saved copy “${name}”`);
			}
			if (action === 'copy') {
				const copies = state<{ rules: unknown; classification: unknown }[]>(
					id,
					'dynamic:copies',
					[]
				);
				const copy = copies[Number(body.index)];
				ensure(copy, 'Copy missing.');
				return result('Copy loaded. Review and save to use it.', { copy });
			}
			if (action === 'visual' || action === 'profileLock') {
				ensure(typeof body.identity === 'string' && body.identity.length < 100, 'Invalid title.');
				const c = s.classification;
				if (action === 'visual') {
					ensure(body.value === '' || visuals.includes(body.value), 'Invalid Visual Class.');
					if (body.value) c.overrides[body.identity] = body.value as Visual;
					else delete c.overrides[body.identity];
				} else {
					ensure(Number.isSafeInteger(body.value) && body.value >= 0, 'Invalid profile.');
					if (body.value) c.locks[body.identity] = body.value;
					else delete c.locks[body.identity];
				}
				save(id, s, {}, revision, true);
				return result(action === 'visual' ? 'Visual Class override saved' : 'Profile lock saved');
			}
			if (action === 'catalog') {
				const { classification, report } = await verifyCatalog(id, s.classification);
				s.classification.keywords = classification.keywords;
				save(id, s, {}, revision, true);
				return result(
					`${report.resolved} keywords verified · ${report.unresolved.length} unresolved${
						report.pending ? ` · ${report.pending} left for the next run` : ''
					}${report.genres.length ? ' · Genre differences: ' + report.genres.join(', ') : ' · Genre IDs match TMDB'}`
				);
			}
			if (action === 'reopen') {
				ensure(confirmed === true, 'Confirmation required.');
				put(id, 'control:decisions', {});
				return result('Locked decisions cleared. The next run evaluates every title again.');
			}
			const safe = ['profiles', 'preview', 'explain'].includes(action);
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
			const client = connect(a);
			try {
				if (action === 'profiles') {
					const profiles = (await client.getQualityProfiles()).map((p) => ({
						id: p.id,
						name: p.name
					}));
					// Default tier mappings become stable profile IDs once they resolve.
					const saved = persistTiers(id, profiles);
					return result(saved ? 'Default tier mappings applied' : '', {
						profiles,
						tiers: resolveTiers(id, settings(id).config.classification, profiles).status
					});
				}
				if (action === 'preview') {
					const draft = body.config ?? s;
					ensure(validate(draft), 'Complete the rules and settings before preview.');
					const lib = await library(a, client, s, body.fresh === true);
					await enrich(id, lib.items, s, secrets);
					summarize(id, lib);
					// Only the saved configuration advances confirmation periods; a draft never writes state.
					const rows = preview(id, lib, draft, JSON.stringify(draft) === JSON.stringify(s));
					return result(`${lib.items.length} titles reviewed · nothing written to Arr`, {
						rows,
						summary: summary(rows),
						progress: state(id, 'tmdbProgress', null),
						profiles: lib.profiles.map((p) => ({ id: p.id, name: p.name })),
						time: lib.time
					});
				}
				if (action === 'explain') {
					ensure(Number.isSafeInteger(item) && item > 0, 'Select a title.');
					const draft: Settings = body.config ?? s;
					ensure(validate(draft), 'Complete the rules and settings before preview.');
					const lib = await library(a, client, s, false, item);
					await enrich(id, lib.items, s, secrets, item, body.refresh === true);
					const [row] = preview(id, lib, draft);
					const t = lib.items[0];
					const c = effective(id, draft.classification, lib.profiles);
					const rules = draft.rules.map((r) =>
						r.tier ? { ...r, target: c.tiers[r.tier].profile || -1 } : r
					);
					const info = classifyLibrary(id, lib, c).get(t.id);
					return result('', {
						detail: {
							row,
							identity: identityOf(t),
							reasons: info?.classified.reasons,
							metadata: info?.metadata,
							error: info?.error,
							trace: explain(t.facts, rules)
						}
					});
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
					if (action === 'apply') await enrich(id, lib.items, s, secrets);
					const changes = await assign(a, client, s, lib, choices, action === 'override');
					return result(changes.slice(0, 10).join(' · ') || 'No changes');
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
