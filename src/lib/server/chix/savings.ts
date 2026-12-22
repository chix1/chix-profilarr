import type { ArrInstance } from '$db/queries/arrInstances.ts';
import { upgradeRunsQueries } from '$db/queries/upgradeRuns.ts';
import { replacedSizes, type HistoryEvent, type Savings } from '$shared/chix/savings.ts';
import { connect } from './library.ts';
import { logger } from '$logger/logger.ts';

/** Space freed by Upgrades so far, or null when Arr cannot be read. */
export async function savings(a: ArrInstance): Promise<Savings | null> {
	const runs = upgradeRunsQueries
		.getByInstanceId(a.id, 10000)
		.filter((r) => !r.config.dryRun && r.results.successful > 0);
	if (!runs.length) return replacedSizes([], []);
	const since = runs[runs.length - 1].startedAt;
	const client = connect(a);
	try {
		const events = await client.get<HistoryEvent[]>(
			`/api/v3/history/since?date=${encodeURIComponent(new Date(since).toISOString())}` +
				(a.type === 'sonarr' ? '&includeEpisode=true' : '')
		);
		return replacedSizes(runs, events);
	} catch (e) {
		await logger.warn('Could not read replaced file sizes', {
			source: 'ChixSavings',
			meta: { instanceId: a.id, error: e instanceof Error ? e.message : String(e) }
		});
		return null;
	} finally {
		client.close();
	}
}
