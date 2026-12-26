import { jobQueueQueries } from '$db/queries/jobQueue.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { upsertScheduledJob } from './queueService.ts';
import { settings } from '../chix/store.ts';

export function scheduleChix(id: number, wake = false) {
	const key = `arr.chix:${id}`;
	const { config: s } = settings(id);
	const enabled =
		arrInstancesQueries.getById(id)?.enabled &&
		(s.tmdb || s.guardFiles || (s.enabled && (s.scheduled || s.newTitles || s.missingPerDay > 0)));
	if (!enabled) {
		jobQueueQueries.unscheduleByDedupeKey(key);
		return;
	}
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
