import { assertEquals } from '@std/assert';
import { replacedSizes, type HistoryEvent } from '$shared/chix/savings.ts';
import type { UpgradeJobLog } from '$lib/server/upgrades/types.ts';

const run = (id: string, startedAt: string, item: number, dryRun = false) =>
	({
		id,
		startedAt,
		config: { dryRun },
		selection: { items: [{ id: item, upgrades: [{}] }] }
	}) as unknown as UpgradeJobLog;
const event = (
	eventType: string,
	date: string,
	size: number,
	extra: Partial<HistoryEvent> = {},
	data = {}
): HistoryEvent => ({ eventType, date, data: { size: String(size), ...data }, ...extra });

Deno.test('a replaced movie counts what was deleted and what was imported', () => {
	const events = [
		event('movieFileDeleted', '2026-12-22T11:04:00Z', 30, { movieId: 1 }, { reason: 'Upgrade' }),
		event('downloadFolderImported', '2026-12-22T11:04:01Z', 4, { movieId: 1 }),
		// Before the run, by hand, and for a movie Upgrades never touched.
		event('downloadFolderImported', '2026-12-22T10:00:00Z', 9, { movieId: 1 }),
		event('movieFileDeleted', '2026-12-22T12:00:00Z', 9, { movieId: 1 }, { reason: 'Manual' }),
		event('movieFileDeleted', '2026-12-22T12:00:00Z', 9, { movieId: 2 }, { reason: 'Upgrade' })
	];
	const s = replacedSizes(
		[run('a', '2026-12-22T11:00:00Z', 1), run('dry', '2026-12-22T11:01:00Z', 1, true)],
		events
	);
	assertEquals(s.total, { before: 30, after: 4, files: 1 });
	assertEquals(s.items['a:1'], { before: 30, after: 4, files: 1 });
});

Deno.test('an unfinished download saves nothing', () => {
	const s = replacedSizes(
		[run('a', '2026-12-22T11:00:00Z', 1)],
		[event('downloadFolderImported', '2026-12-22T11:04:01Z', 4, { movieId: 1 })]
	);
	assertEquals(s, { total: { before: 0, after: 0, files: 0 }, items: {} });
});

Deno.test('seasons are counted apart and a double episode only once', () => {
	const at = '2026-12-22T04:04:00Z';
	const deleted = (season: number, file: string) =>
		event(
			'episodeFileDeleted',
			at,
			10,
			{ seriesId: 5, sourceTitle: file, episode: { seasonNumber: season } },
			{ reason: 'Upgrade' }
		);
	const imported = (season: number, fileId: string) =>
		event(
			'downloadFolderImported',
			at,
			2,
			{ seriesId: 5, episode: { seasonNumber: season } },
			{ fileId }
		);
	const s = replacedSizes(
		[run('a', '2026-12-22T04:00:00Z', 5)],
		[deleted(1, 'x'), deleted(1, 'x'), imported(1, '1'), imported(1, '1')].concat([
			deleted(2, 'y'),
			imported(2, '2'),
			imported(3, '3')
		])
	);
	assertEquals(s.items['a:5:1'], { before: 10, after: 2, files: 1 });
	assertEquals(s.items['a:5'], { before: 20, after: 4, files: 2 });
	assertEquals(s.items['a:5:3'], undefined, 'a season that was missing is not a replacement');
	assertEquals(s.total, { before: 20, after: 4, files: 2 });
});
