import { jobQueueRegistry } from '../queueRegistry.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { logger } from '$logger/logger.ts';
import { connect, library } from '../../chix/library.ts';
import { summarize } from '../../chix/dashboard.ts';
import { assign, preview } from '../../chix/profiles.ts';
import { enrich } from '../../chix/providers.ts';
import { persistTiers } from '../../chix/tiers.ts';
import { check, remember } from '../../chix/control.ts';
import { exclusive, history, settings, paused, state, put, message } from '../../chix/store.ts';

jobQueueRegistry.register('arr.chix', async (job) => {
	const id = Number(job.payload.instanceId);
	const a = arrInstancesQueries.getById(id);
	const initial = settings(id).config;
	const light =
		initial.guardFiles || (initial.enabled && (initial.newTitles || initial.missingPerDay > 0));
	if (!a?.enabled || !(initial.tmdb || light || (initial.enabled && initial.scheduled)))
		return { status: 'cancelled' };
	const after = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
	if (paused()) return { status: 'skipped', output: 'Global pause', rescheduleAt: after(60) };
	try {
		const output = await exclusive(id, async () => {
			const client = connect(a);
			try {
				if (light) {
					const results = await check(a, client, initial, settings(id).secrets);
					if (Date.now() < state(id, 'control:nextFull', 0))
						return `New titles and protection · ${results.join(' · ') || 'nothing to do'}`;
				}
				const lib = await library(a, client, initial, true);
				// Default tier mappings become stable profile IDs once they resolve.
				persistTiers(id, lib.profiles);
				const { config: s, secrets } = settings(id);
				// Incremental metadata refresh, then the daily local re-evaluation that
				// advances confirmation periods and catches the 365-day boundary.
				if (s.tmdb || s.scheduled) await enrich(id, lib.items, s, secrets);
				if (
					Date.now() - state(id, 'stability:lastEvaluation', 0) >=
					s.classification.evaluationHours * 3600000
				)
					preview(id, lib, s, true);
				summarize(id, lib);
				const due = Date.now() >= state(id, 'nextAutomation', 0);
				const results: string[] = [];
				if (s.enabled && s.scheduled && due && !paused()) {
					results.push(...(await assign(a, client, s, lib)));
					put(id, 'nextAutomation', Date.now() + s.interval * 60000);
				}
				if (s.lockDecisions) remember(id, preview(id, lib, s));
				const pending = s.tmdb && state(id, 'tmdbProgress', { pending: 0 }).pending > 0;
				put(id, 'control:nextFull', Date.now() + (pending ? 60000 : s.interval * 60000));
				return `${lib.items.length} titles · ${results.length} actions`;
			} finally {
				client.close();
			}
		});
		put(id, 'failures', 0);
		const s = settings(id).config;
		return {
			status: 'success',
			output,
			rescheduleAt: after(
				Math.min(
					Math.max(5, (state(id, 'control:nextFull', 0) - Date.now()) / 1000),
					s.guardFiles || (s.enabled && (s.newTitles || s.missingPerDay > 0))
						? s.newMinutes * 60
						: Infinity
				)
			)
		};
	} catch (e) {
		const count = state(id, 'failures', 0) + 1;
		put(id, 'failures', count);
		const error = message(e);
		history(id, { id: 0, title: a.name }, 'job', 'failed', error);
		await logger.warn(error, { source: 'Chix', meta: { instanceId: id } });
		return {
			status: 'failure',
			error,
			rescheduleAt: after(Math.min(3600, 30 * 2 ** Math.min(count, 7)))
		};
	}
});
