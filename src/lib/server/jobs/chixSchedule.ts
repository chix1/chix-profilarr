import { jobQueueQueries } from '$db/queries/jobQueue.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { upsertScheduledJob } from './queueService.ts';
import { settings, paused, put } from '../chix/store.ts';
import { subtitlePattern } from '../chix/files.ts';
import { adaptiveSettings } from '../chix/adaptive.ts';

const watches = new Map<number, Deno.FsWatcher>();
export function scheduleChix(id: number, wake = false) {
	const key = `arr.chix:${id}`;
	const { config: s } = settings(id);
	const enabled =
		arrInstancesQueries.getById(id)?.enabled &&
		(s.protect || adaptiveSettings(id).config.enabled || (s.enabled && (s.scheduled || s.replace)));
	if (!enabled || !s.watch || !s.protect) {
		watches.get(id)?.close();
		watches.delete(id);
	}
	if (!enabled) {
		jobQueueQueries.unscheduleByDedupeKey(key);
		return;
	}
	if (s.protect && s.watch && !watches.has(id)) startWatcher(id);
	const current = jobQueueQueries.getByDedupeKey(key);
	const when = Date.now() + (wake ? 5000 : 30000);
	const runAt =
		current?.status === 'queued' && Date.parse(current.runAt) < when
			? current.runAt
			: new Date(when).toISOString();
	upsertScheduledJob({
		jobType: 'arr.chix',
		runAt,
		source: 'schedule',
		dedupeKey: key,
		payload: { instanceId: id }
	});
}
function startWatcher(id: number) {
	try {
		const watcher = Deno.watchFs(Deno.env.get('CHIX_MEDIA_ROOT') || '/data/media', {
			recursive: true
		});
		watches.set(id, watcher);
		put(id, 'watch', 'Monitoring');
		void (async () => {
			let last = 0;
			try {
				for await (const e of watcher) {
					if (
						!paused() &&
						Date.now() - last > 30000 &&
						['create', 'modify', 'remove', 'rename'].includes(e.kind) &&
						e.paths.some((p) => subtitlePattern.test(p))
					) {
						last = Date.now();
						scheduleChix(id, true);
					}
				}
			} catch {
				put(id, 'watch', 'Watcher unavailable. Scheduled reconciliation remains active.');
			} finally {
				if (watches.get(id) === watcher) watches.delete(id);
			}
		})();
	} catch {
		put(id, 'watch', 'Watcher unavailable. Scheduled reconciliation remains active.');
	}
}
