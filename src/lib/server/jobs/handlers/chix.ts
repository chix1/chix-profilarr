import { jobQueueRegistry } from '../queueRegistry.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { db } from '$db/db.ts';
import { notificationManager } from '$notifications/NotificationManager.ts';
import { NotificationTypes } from '$notifications/types.ts';
import { logger } from '$logger/logger.ts';
import { connect, library } from '../../chix/library.ts';
import { automate, confirmImports } from '../../chix/replacement.ts';
import { summarize } from '../../chix/dashboard.ts';
import { assign } from '../../chix/profiles.ts';
import { enrich } from '../../chix/providers.ts';
import { scan } from '../../chix/protection.ts';
import { exclusive, history, settings, paused, state, put, message } from '../../chix/store.ts';
import { adaptiveSettings, adaptivePreview } from '../../chix/adaptive.ts';
import { adaptiveMetadata } from '../../chix/adaptive-metadata.ts';

jobQueueRegistry.register('arr.chix', async (job, ctx) => {
	const id = Number(job.payload.instanceId);
	const a = arrInstancesQueries.getById(id);
	const { config: s, secrets } = settings(id);
	const adaptive = adaptiveSettings(id).config;
	if (!a?.enabled || !(adaptive.enabled || s.protect || (s.enabled && (s.scheduled || s.replace))))
		return { status: 'cancelled' };
	const after = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
	if (paused()) return { status: 'skipped', output: 'Global pause', rescheduleAt: after(60) };
	try {
		const output = await exclusive(id, async () => {
			const client = connect(a);
			try {
				const lib = await library(a, client, s, true);
				if (
					adaptive.enabled &&
					(state(id, 'adaptive:progress', { pending: 0 }).pending > 0 ||
						Date.now() - state(id, 'adaptive:lastEvaluation', 0) >=
							adaptive.evaluationHours * 3600000)
				) {
					const metadata = await adaptiveMetadata(id, lib.items, adaptive);
					adaptivePreview(id, lib, adaptive, metadata, true);
				}
				summarize(id, lib);
				confirmImports(id, lib);
				const report = s.protect ? await scan(id, s, lib, false, ctx?.progress) : null;
				if (report?.failures) {
					await notificationManager.notify({
						type: NotificationTypes.BACKUP_FAILED,
						severity: 'warning',
						title: 'Subtitle Protection',
						message: `${a.name} · ${report.failures} media items could not be verified.`
					});
				}
				const due = Date.now() >= state(id, 'nextAutomation', 0);
				const results: string[] = [];
				if (s.enabled && due && !report?.failures && !paused()) {
					if (s.scheduled || (adaptive.enabled && adaptive.automatic)) {
						if (!adaptive.enabled) await enrich(id, lib.items, s, secrets);
						results.push(...(await assign(a, client, s, lib)));
					}
					if (
						!adaptive.enabled &&
						s.replace &&
						s.autoReplace &&
						!results.length &&
						(await automate(a, client, s, lib))
					)
						results.push('Replacement submitted');
					put(id, 'nextAutomation', Date.now() + s.interval * 60000);
				}
				return `${lib.items.length} titles · ${report?.files ?? 0} files checked · ${report?.failures ?? 0} failed · ${results.length} actions`;
			} finally {
				client.close();
			}
		});
		put(id, 'failures', 0);
		const settling = db.queryFirst(
			'SELECT 1 FROM chix_media WHERE instance=? AND previous IS NOT NULL',
			id
		);
		return {
			status: 'success',
			output,
			rescheduleAt: after(
				adaptive.enabled && state(id, 'adaptive:progress', { pending: 0 }).pending > 0
					? 60
					: settling
						? Math.min(s.settleSeconds, s.interval * 60)
						: s.interval * 60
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
