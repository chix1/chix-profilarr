import { db } from '$db/db.ts';
import { type ArrInstance } from '$db/queries/arrInstances.ts';
import { type Settings } from '$shared/chix/settings.ts';
import { type Arr, type Library, library } from './library.ts';
import { backup, preflight, reconcile } from './subtitles.ts';
import { roots, hash } from './files.ts';
import { Bazarr } from './bazarr.ts';
import {
	ensure,
	exclusive,
	day,
	history,
	settings,
	paused,
	put,
	message,
	Problem
} from './store.ts';

export function recordEvent(id: number, item: number, fingerprint: string) {
	ensure(Number.isSafeInteger(item) && item > 0, 'Invalid Arr event');
	db.execute('DELETE FROM chix_events WHERE time<?', Date.now() - day * 7);
	return (
		db.execute(
			'INSERT OR IGNORE INTO chix_events VALUES(?,?,?,?)',
			id,
			hash(fingerprint),
			item,
			Date.now()
		) === 1
	);
}
export async function scan(
	id: number,
	s: Settings,
	lib: Library,
	manual = false,
	progress?: (label: string) => void
) {
	const r = await roots();
	const baz = s.bazarrUrl ? new Bazarr(s, settings(id).secrets.bazarr) : undefined;
	let files = 0,
		failures = 0;
	for (const t of lib.items) {
		if (paused()) throw new Problem('Global pause.');
		if (
			t.warnings.includes('Incomplete file inventory') ||
			t.warnings.includes('Incomplete media identity')
		) {
			failures++;
			history(
				id,
				t,
				'backup',
				'failed',
				'Incomplete media inventory. Verify Arr paths and file IDs.'
			);
			continue;
		}
		for (const m of t.files) {
			try {
				if (manual) await backup(id, s, r, m);
				else await reconcile(id, s, r, m, baz);
				if (++files % 50 === 0) progress?.(`Checked ${files} media files`);
			} catch (e) {
				failures++;
				history(id, t, 'backup', 'failed', message(e));
				db.execute(
					"UPDATE chix_media SET status='failed' WHERE instance=? AND identity=?",
					id,
					m.identity
				);
			}
		}
	}
	const report = { files, failures, time: Date.now() };
	put(id, 'scan', report);
	return report;
}
// Also guard original Profilarr live searches, including a complete series search.
// A dry run never reaches this function.
export async function protectedSearch<T>(
	a: ArrInstance,
	c: Arr,
	items: number[],
	send: () => Promise<T>
) {
	const { config: s } = settings(a.id);
	if (!s.protect && !s.replace && !s.enabled) return send();
	return await exclusive(a.id, async () => {
		ensure(!paused(), 'Automation paused.');
		try {
			const r = s.protect ? await roots() : undefined;
			for (const id of items) {
				ensure(
					!db.queryFirst(
						"SELECT 1 FROM chix_history WHERE instance=? AND item=? AND kind='replacement' AND status IN ('pending','submitted','uncertain')",
						a.id,
						id
					),
					'Storage replacement already active.'
				);
				if (r) {
					const lib = await library(a, c, s, true, id);
					ensure(lib.items[0]?.id === id, 'Missing item.');
					await preflight(a.id, s, r, lib.items[0]);
				}
			}
		} catch (e) {
			history(a.id, { id: 0, title: 'Upgrades' }, 'backup', 'blocked', message(e));
			throw new Problem('Upgrade blocked. Check Subtitle Protection and pending replacements.');
		}
		ensure(!paused(), 'Automation paused.');
		return await send();
	});
}
