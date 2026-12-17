import { db } from '$db/db.ts';
import { csv } from '$shared/chix/rules.ts';
import type { Settings } from '$shared/chix/settings.ts';
import type { Media, Title } from './library.ts';
import { ensure, history, finish, message, paused, Problem, day, state, put } from './store.ts';
import {
	type Roots,
	type Track,
	mediaPath,
	sidecars,
	same,
	readStable,
	verify,
	storeObject,
	hash,
	inspect,
	stem,
	publish,
	objectPath
} from './files.ts';
import { Bazarr } from './bazarr.ts';

export interface Version extends Track {
	id: number;
	identity: string;
	file: number;
	media: string;
	name: string;
	digest: string;
	time: number;
	ext: string;
	bytes: number;
	origin: string;
	sync: string;
	pinned: number;
}
type Remembered = {
	current: string;
	previous: string | null;
	since: number;
	status: string;
	attempts: number;
	due: number;
};
type Snapshot = Media & { stamp?: number };
export function versions(id: number, identity: string) {
	return db.query<Version>(
		'SELECT * FROM chix_versions WHERE instance=? AND identity=? ORDER BY id DESC',
		id,
		identity
	);
}
function remember(id: number, f: Media) {
	return db.queryFirst<Remembered>(
		'SELECT * FROM chix_media WHERE instance=? AND identity=?',
		id,
		f.identity
	);
}
function item(m: Media) {
	return { id: m.item, title: m.title };
}
function status(id: number, m: Media, next: string, previous: string | null = null, attempts = 0) {
	db.execute(
		'UPDATE chix_media SET status=?,previous=?,attempts=?,due=? WHERE instance=? AND identity=?',
		next,
		previous,
		attempts,
		attempts ? Date.now() + Math.min(3600, 30 * 2 ** attempts) * 1000 : 0,
		id,
		m.identity
	);
}
function validateMedia(m: Media) {
	ensure(
		m.external && m.file && (m.kind === 'movie' || m.episodes.length > 0),
		'Missing stable movie or episode identity.'
	);
}
// Serialize object creation and catalog pruning across instances sharing a volume.
let pending = Promise.resolve();
async function catalog<T>(fn: () => Promise<T>) {
	const result = pending.then(fn);
	pending = result.then(
		() => {},
		() => {}
	);
	return await result;
}
export function backup(id: number, s: Settings, r: Roots, m: Media, incremental = false) {
	return catalog(() => snapshot(id, s, r, m, incremental));
}
async function snapshot(
	id: number,
	s: Settings,
	r: Roots,
	m: Media,
	incremental: boolean,
	strict = false
) {
	validateMedia(m);
	const { path, stamp } = await mediaPath(r, s, m);
	const list = await sidecars(r, path, strict);
	const meta = [];
	for (const file of list) {
		const st = await Deno.lstat(file.path);
		meta.push([file.name, st.size, st.mtime?.getTime(), st.ctime?.getTime()]);
	}
	const key = 'inventory:' + m.identity;
	const signature = hash(JSON.stringify([m.file, m.path, stamp, meta]));
	const previous = state<{ signature: string; verified: number } | null>(id, key, null);
	if (incremental && previous?.signature === signature && Date.now() - previous.verified < day) {
		const record = remember(id, m);
		if (record && record.status !== 'failed') return list.length;
	}
	const prior = versions(id, m.identity);
	const rows = [];
	for (const file of list) {
		const bytes = await readStable(r.media, file.path);
		const digest = await storeObject(r, bytes);
		const last = prior.find((v) => v.name === file.name && v.file === m.file);
		rows.push({ file, digest, bytes: bytes.length, changed: !last || last.digest !== digest });
	}
	const again = await sidecars(r, path, strict);
	ensure(
		JSON.stringify(list) === JSON.stringify(again),
		'Subtitle inventory changed during backup.'
	);
	for (const row of rows) {
		ensure(
			hash(await readStable(r.media, row.file.path)) === row.digest,
			'Subtitle changed during backup.'
		);
	}
	ensure((await mediaPath(r, s, m)).stamp === stamp, 'Video changed during backup.');
	const now = Date.now();
	for (const row of rows) {
		const f = row.file;
		if (
			!row.changed &&
			!(['.sub', '.idx'].includes(f.ext) && rows.some((x) => x.changed && x.file.stem === f.stem))
		)
			continue;
		db.execute(
			`INSERT INTO chix_versions(instance,identity,media,file,name,language,flags,ext,digest,bytes,time)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
			id,
			m.identity,
			JSON.stringify(m),
			m.file,
			f.name,
			f.language,
			f.flags,
			f.ext,
			row.digest,
			row.bytes,
			now
		);
	}
	if (rows.some((x) => x.changed))
		history(id, item(m), 'backup', 'verified', `${rows.length} subtitle files checked`);
	const old = remember(id, m),
		before: Snapshot | undefined = old && JSON.parse(old.current);
	if (
		!before ||
		before.file !== m.file ||
		before.path !== m.path ||
		before.size !== m.size ||
		before.stamp !== stamp
	) {
		db.execute(
			'INSERT OR REPLACE INTO chix_media(instance,identity,current,previous,since,status) VALUES(?,?,?,?,?,?)',
			id,
			m.identity,
			JSON.stringify({ ...m, stamp }),
			old?.previous ?? old?.current ?? null,
			now,
			old ? 'settling' : list.length ? 'verified' : 'no external subtitles'
		);
	} else if (!old?.previous && old?.status !== 'review')
		status(id, m, list.length ? 'verified' : 'no external subtitles');
	ensure(
		!list.some((f) => f.ext === '.idx' && !list.some((p) => p.stem === f.stem && p.ext === '.sub')),
		'Incomplete IDX/SUB pair'
	);
	put(id, key, { signature, verified: now });
	return list.length;
}
export async function preflight(id: number, s: Settings, r: Roots, t: Title) {
	ensure(!paused(), 'Automation paused.');
	ensure(
		!t.warnings.includes('Incomplete file inventory') &&
			!t.warnings.includes('Incomplete media identity'),
		'Cannot verify the full media inventory.'
	);
	ensure(t.facts.hasFile === false || t.files.length, 'Missing file details.');
	for (const m of t.files) {
		await catalog(() => snapshot(id, s, r, m, false, true));
		ensure(!remember(id, m)?.previous, 'Wait for subtitle reconciliation.');
	}
}
export function eligible(s: Settings, v: Version, embedded: Track[], manual = false) {
	if (manual) return true;
	if (v.language === 'und' || (v.language !== 'sv' && !csv(s.languages).includes(v.language)))
		return false;
	if (v.language === 'en') {
		if (s.english === 'bazarr') return false;
		if (s.english === 'external' || (s.english === 'manual' && v.origin === 'manual')) return true;
	}
	return !embedded.some((e) => same(v, e));
}
function matchedPair(v: Version, all: Version[]) {
	const pair = all.find(
		(p) =>
			p.file === v.file &&
			stem(p.name) === stem(v.name) &&
			p.time === v.time &&
			p.ext === (v.ext === '.idx' ? '.sub' : '.idx')
	);
	if (v.ext === '.idx') ensure(pair, 'Missing matching SUB version.');
	return ['.idx', '.sub'].includes(v.ext) && pair ? [v, pair] : [v];
}
export async function restore(
	id: number,
	s: Settings,
	r: Roots,
	m: Media,
	v: Version,
	baz?: Bazarr,
	manual = false,
	tracks?: Track[]
) {
	validateMedia(m);
	const old: Media = JSON.parse(v.media);
	ensure(
		old.identity === m.identity && v.identity === m.identity,
		'Different movie or episode set.'
	);
	ensure(
		old.edition.toLowerCase() === m.edition.toLowerCase(),
		'Edition changed. Review timing before manually importing the backup.'
	);
	const { path, stamp } = await mediaPath(r, s, m);
	const embedded = tracks ?? (await inspect(path));
	if (!eligible(s, v, embedded, manual)) return 'skipped';
	const existing = await sidecars(r, path);
	if (existing.some((e) => same(v, e))) {
		if (s.conflict === 'review' || manual)
			throw new Problem('External track already present. Both copies preserved.');
		return 'conflict';
	}
	const pair = matchedPair(v, versions(id, m.identity));
	const prepared = [];
	for (const row of pair) {
		ensure(
			/^[a-z]{2,3}$/.test(row.language) &&
				/^(\.forced)?(\.hi)?$/.test(row.flags) &&
				/^\.(srt|vtt|ssa|ass|idx|sub|sup|smi|sbv)$/.test(row.ext),
			'Invalid subtitle suffix'
		);
		const dest = `${stem(path)}.${row.language}${row.flags}${row.ext}`;
		prepared.push({ dest, bytes: await verify(r, row.digest), row });
	}
	ensure(!paused() && (await mediaPath(r, s, m)).stamp === stamp, 'Paused or media changed.');
	for (const x of prepared) {
		await publish(r.media, x.dest, x.bytes);
		ensure(
			hash(await readStable(r.media, x.dest)) === x.row.digest,
			'Restore verification failed.'
		);
	}
	history(id, item(m), 'restore', 'verified', `${v.language}${v.flags} · version ${v.id}`);
	db.execute('UPDATE chix_versions SET pinned=1 WHERE id=?', v.id);

	if (!baz) {
		history(id, item(m), 'sync', 'review', 'Restored. Configure Bazarr or check timing manually.');
		return 'restored';
	}
	const queue = state<SyncTask[]>(id, 'sync:' + m.identity, []);
	queue.push({ version: v.id, file: m.file, attempt: 0, runAt: 0, sync: s.sync });
	put(id, 'sync:' + m.identity, queue);
	await followUp(id, s, r, m, baz);
	return 'restored';
}

type SyncTask = { version: number; file: number; attempt: number; runAt: number; sync: boolean };
// Persist retries only for safe scans and index checks. Never repeat an
// ambiguous sync request that may already have modified the subtitle.
async function followUp(id: number, s: Settings, r: Roots, m: Media, baz: Bazarr) {
	const key = 'sync:' + m.identity;
	const queue = state<SyncTask[]>(id, key, []);
	for (const job of [...queue]) {
		if (job.runAt > Date.now() || paused()) continue;
		const remove = () => {
			const i = queue.indexOf(job);
			if (i >= 0) queue.splice(i, 1);
			put(id, key, queue);
		};
		let log: number | undefined;
		let retryable = true;
		try {
			const v = versions(id, m.identity).find((v) => v.id === job.version);
			ensure(
				v && job.file === m.file,
				'Media changed before synchronization. Check timing manually.'
			);
			const { path, stamp } = await mediaPath(r, s, m);
			const dest = stem(path) + '.' + v.language + v.flags + v.ext;
			await baz.scan(m);
			if (!job.sync || !s.sync) {
				remove();
				continue;
			}
			retryable = v.ext === '.srt' && (m.kind === 'movie' || m.episodes.length === 1);
			ensure(retryable, 'Check timing manually for multi-episode or non-SRT tracks.');
			await baz.indexed(m, r, path, dest);
			retryable = false;
			ensure(
				hash(await readStable(r.media, dest)) === v.digest &&
					(await mediaPath(r, s, m)).stamp === stamp,
				'Track or video changed after scan. Check timing manually.'
			);
			if (paused()) return;
			remove();
			log = history(
				id,
				item(m),
				'sync',
				'review',
				'Sync requested. Verify timing before making further changes.'
			);
			await baz.sync(m, r, dest, v);
			const changed = hash(await readStable(r.media, dest)) !== v.digest;
			const detail = changed
				? 'File changed. Verify timing.'
				: 'Sync requested. File unchanged. Check timing.';
			db.execute('UPDATE chix_versions SET sync=? WHERE id=?', detail, v.id);
			finish(log, 'review', detail);
		} catch (e) {
			const detail = message(e);
			if (retryable && s.protect && job.file === m.file && ++job.attempt < 5) {
				job.runAt = Date.now() + Math.min(3600, 30 * 2 ** job.attempt) * 1000;
				put(id, key, queue);
				history(id, item(m), 'sync', 'retry', detail);
				continue;
			}
			remove();
			db.execute("UPDATE chix_versions SET sync='Review required' WHERE id=?", job.version);
			if (log !== undefined) finish(log, 'review', detail);
			else history(id, item(m), 'sync', 'review', detail);
		}
	}
}
export async function reconcile(
	id: number,
	s: Settings,
	r: Roots,
	m: Media,
	baz?: Bazarr,
	probe = inspect
) {
	await backup(id, s, r, m, true);
	if (baz) await followUp(id, s, r, m, baz);
	const record = remember(id, m)!;
	if (!record.previous || Date.now() < Math.max(record.since + s.settleSeconds * 1000, record.due))
		return;
	const prev: Media = JSON.parse(record.previous);
	try {
		const { path } = await mediaPath(r, s, m);
		const embedded = await probe(path);
		const all = versions(id, m.identity).filter((v) => v.file === prev.file);
		if (!s.autoRestore) {
			status(id, m, 'review');
			history(id, item(m), 'import', 'review', 'New file detected. Manual restoration only.');
			return;
		}
		const seen = new Set<string>();
		const candidates = all.filter((v) => eligible(s, v, embedded));
		for (const v of candidates) {
			const key = v.language + v.flags;
			if (seen.has(key)) continue;
			seen.add(key);
			const preferred = candidates.find((p) => same(v, p) && p.origin === 'manual') ?? v;
			await restore(id, s, r, m, preferred, baz, false, embedded);
		}
		const ext = await sidecars(r, path);
		if (
			baz &&
			s.searchMissing &&
			!ext.some((x) => x.language === 'sv' && !x.flags) &&
			!embedded.some((x) => x.language === 'sv' && !x.flags)
		) {
			await baz.scan(m, true);
			history(id, item(m), 'bazarr', 'requested', 'Requested missing subtitles');
		}
		status(id, m, 'checked');
		history(
			id,
			item(m),
			'import',
			'checked',
			`Checked ${seen.size} subtitle categories after import`
		);
	} catch (e) {
		const attempt = record.attempts + 1;
		status(
			id,
			m,
			attempt >= 5 ? 'review' : 'retry',
			attempt >= 5 ? null : record.previous,
			attempt
		);
		history(id, item(m), 'import', attempt >= 5 ? 'review' : 'retry', message(e));
	}
}
// Retention is an explicit action. Never remove the latest version of any file,
// a pinned version, or anything associated with an unsettled import.
export function prune(id: number, s: Settings, r: Roots) {
	return catalog(() => pruneVersions(id, s, r));
}
async function pruneVersions(id: number, s: Settings, r: Roots) {
	ensure(s.keep > 0, 'Unlimited retention is enabled.');
	const stale = db.query<Version>(
		`SELECT * FROM (
 SELECT v.*, ROW_NUMBER() OVER (PARTITION BY v.identity,v.file,v.name ORDER BY v.id DESC) n
 FROM chix_versions v JOIN chix_media m ON m.instance=v.instance AND m.identity=v.identity
 WHERE v.instance=? AND m.previous IS NULL AND m.status IN ('verified','checked'))
 WHERE n>? AND pinned=0 AND sync='unknown' AND ext NOT IN ('.idx','.sub')`,
		id,
		s.keep
	);
	for (const v of stale) {
		const latest = versions(id, v.identity).find((x) => x.file === v.file && x.name === v.name)!;
		await verify(r, latest.digest);
		db.execute('DELETE FROM chix_versions WHERE id=? AND pinned=0', v.id);
		if (!db.queryFirst('SELECT 1 FROM chix_versions WHERE digest=?', v.digest)) {
			const path = await objectPath(r, v.digest);
			await verify(r, v.digest);
			if (!db.queryFirst('SELECT 1 FROM chix_versions WHERE digest=?', v.digest))
				await Deno.remove(path);
		}
	}
	return stale.length;
}
