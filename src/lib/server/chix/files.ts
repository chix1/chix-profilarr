import { basename, dirname, extname, join, relative, resolve, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { ensure, Problem } from './store.ts';
import type { Media } from './library.ts';
import type { Settings } from '$shared/chix/settings.ts';

const videoPattern = /\.(mkv|mp4|avi|m4v|ts|mov|webm|mpg|mpeg|m2ts|wmv|flv|ogm)$/i;
export const subtitlePattern = /\.(srt|ass|ssa|vtt|idx|sub|sup|smi|sbv)$/i;
export const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const languages: Record<string, string> = {
	swe: 'sv',
	sv: 'sv',
	svenska: 'sv',
	swedish: 'sv',
	eng: 'en',
	english: 'en',
	en: 'en',
	nor: 'no',
	dan: 'da',
	fin: 'fi',
	ger: 'de',
	deu: 'de',
	fra: 'fr',
	fre: 'fr',
	spa: 'es',
	ita: 'it',
	por: 'pt',
	nld: 'nl'
};
export function language(code: string) {
	const key = code.toLowerCase().split('-')[0];
	return Object.hasOwn(languages, key) ? languages[key] : /^[a-z]{2,3}$/.test(key) ? key : 'und';
}
export function identify(suffix: string) {
	const pieces = suffix
		.toLowerCase()
		.split(/[. _]+/)
		.filter(Boolean);
	const forced = pieces.includes('forced');
	const hi = pieces.some((p) => ['hi', 'sdh', 'cc', 'hearing-impaired'].includes(p));
	const token = pieces.find(
		(p) => !['hi', 'forced', 'sdh', 'cc', 'default', 'normal', 'hearing-impaired'].includes(p)
	);
	return { language: language(token ?? ''), flags: flags(forced, hi) };
}
export const flags = (forced: boolean, hi: boolean) =>
	(forced ? '.forced' : '') + (hi ? '.hi' : '');
export type Track = { language: string; flags: string };
export type Sidecar = Track & { path: string; name: string; ext: string; stem: string };
export const stem = (path: string) => path.slice(0, -extname(path).length);
export const same = (a: Track, b: Track) => a.language === b.language && a.flags === b.flags;
export function inside(root: string, path: string) {
	const rel = relative(root, path);
	return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}
async function safety(root: string, path: string) {
	ensure(inside(root, path), 'Path outside approved mount');
	let part = root;
	for (const p of relative(root, path).split(sep)) {
		part = join(part, p);
		const stat = await Deno.lstat(part);
		ensure(!stat.isSymlink && inside(root, await Deno.realPath(part)), 'Symlink or unsafe path');
	}
}
export async function roots() {
	const media = Deno.env.get('CHIX_MEDIA_ROOT') || '/data/media';
	const backup = Deno.env.get('CHIX_BACKUP_ROOT') || '/subtitle-backup';
	ensure(isAbsolute(media) && isAbsolute(backup), 'Configure absolute mount paths.');
	const m = await Deno.realPath(media),
		b = await Deno.realPath(backup);
	ensure(
		m !== b && !inside(m, b) && !inside(b, m) && dirname(m) !== m && dirname(b) !== b,
		'Media and backup roots must be separate.'
	);
	return { media: m, backup: b };
}
export type Roots = Awaited<ReturnType<typeof roots>>;
export async function mediaPath(r: Roots, s: Settings, f: Media) {
	const root = s.arrRoot.replace(/\/$/, '') + '/';
	ensure(
		f.path.startsWith(root) &&
			!/[\\:\0]/.test(f.path) &&
			!f.path.split('/').some((v) => v === '..' || v === '.'),
		'Invalid media mapping.'
	);
	const path = resolve(r.media, f.path.slice(root.length));
	await safety(r.media, path);
	const stat = await Deno.lstat(path);
	ensure(
		stat.isFile && stat.size > 0 && stat.size === f.size && videoPattern.test(path),
		'Media missing or still changing.'
	);
	return { path, stamp: stat.mtime?.getTime() };
}
export async function sidecars(r: Roots, path: string, strict = false) {
	const base = basename(stem(path)),
		found: Sidecar[] = [];
	const entries = [];
	for await (const ent of Deno.readDir(dirname(path))) entries.push(ent);
	const videos = entries
		.filter((e) => videoPattern.test(e.name))
		.map((e) => stem(e.name))
		.sort((a, b) => b.length - a.length);
	for (const ent of entries) {
		const name = ent.name;
		if (!subtitlePattern.test(name)) continue;
		const prefix = stem(name);
		const owner = videos.find(
			(v) =>
				prefix === v || ['.', ' ', '-', '_'].some((delimiter) => prefix.startsWith(v + delimiter))
		);
		if (strict)
			ensure(
				owner,
				'Unassociated subtitle in the media directory. Check its basename before upgrading.'
			);
		if (owner !== base) continue;
		ensure(ent.isFile && !ent.isSymlink, 'Unsafe subtitle path');
		const full = join(dirname(path), name);
		await safety(r.media, full);
		found.push({
			...identify(prefix.slice(base.length).replace(/^[. _-]+/, '')),
			path: full,
			name,
			ext: extname(name).toLowerCase(),
			stem: prefix
		});
	}
	return found.sort((a, b) => a.name.localeCompare(b.name));
}
export async function readStable(root: string, path: string) {
	await safety(root, path);
	const before = await Deno.lstat(path);
	ensure(
		before.isFile && before.size > 0 && before.size <= 128 * 1024 * 1024,
		'Unreadable or oversized subtitle'
	);
	const content = await Deno.readFile(path);
	const after = await Deno.lstat(path);
	ensure(
		before.size === content.length &&
			after.size === before.size &&
			before.mtime?.getTime() === after.mtime?.getTime() &&
			!after.isSymlink,
		'Subtitle changing during read.'
	);
	return content;
}
// Write a complete file privately, then link it into place without replacing an existing entry.
export async function publish(root: string, path: string, data: Uint8Array) {
	ensure(inside(root, path), 'Destination outside approved mount');
	if (dirname(path) !== root) await safety(root, dirname(path));
	const temp = await Deno.makeTempFile({ dir: dirname(path), prefix: '.chix-' });
	try {
		await Deno.writeFile(temp, data, { create: false, mode: 0o640 });
		const fh = await Deno.open(temp, { write: true });
		try {
			await fh.sync();
		} finally {
			fh.close();
		}
		if (Deno.build.os !== 'windows') await Deno.chmod(temp, 0o640);
		if (dirname(path) !== root) await safety(root, dirname(path));
		await Deno.link(temp, path);
	} finally {
		await Deno.remove(temp);
	}
}
export async function objectPath(r: Roots, digest: string, create = false) {
	ensure(/^[a-f0-9]{64}$/.test(digest), 'Bad checksum');
	const dir = join(r.backup, digest.slice(0, 2));
	if (create)
		try {
			await Deno.mkdir(dir);
		} catch (e) {
			if (!(e instanceof Deno.errors.AlreadyExists)) throw e;
		}
	await safety(r.backup, dir);
	return join(dir, digest);
}
export async function verify(r: Roots, digest: string) {
	const bytes = await readStable(r.backup, await objectPath(r, digest));
	ensure(hash(bytes) === digest, 'Backup checksum failed. Preserve the object and check storage.');
	return bytes;
}
export async function storeObject(r: Roots, data: Uint8Array) {
	const digest = hash(data);
	const path = await objectPath(r, digest, true);
	try {
		await Deno.lstat(path);
	} catch (e) {
		if (!(e instanceof Deno.errors.NotFound)) throw e;
		try {
			await publish(r.backup, path, data);
		} catch (err) {
			if (!(err instanceof Deno.errors.AlreadyExists)) throw err;
		}
	}
	await verify(r, digest);
	return digest;
}
export async function inspect(path: string): Promise<Track[]> {
	const p = new Deno.Command('ffprobe', {
		args: [
			'-v',
			'error',
			'-protocol_whitelist',
			'file',
			'-select_streams',
			's',
			'-show_entries',
			'stream_tags=language:stream_disposition=forced,hearing_impaired',
			'-of',
			'json',
			path
		],
		env: { LD_LIBRARY_PATH: '' },
		signal: AbortSignal.timeout(60000),
		stdout: 'piped',
		stderr: 'null'
	});
	const result = await p.output();
	if (!result.success)
		throw new Problem('Cannot inspect embedded tracks. Check ffprobe and media access.');
	const obj = JSON.parse(new TextDecoder().decode(result.stdout));
	ensure(Array.isArray(obj.streams), 'Missing subtitle track inventory');
	return obj.streams.map(
		(t: {
			tags?: { language?: string };
			disposition?: { forced: number; hearing_impaired: number };
		}) => ({
			language: language(t.tags?.language ?? ''),
			flags: flags(!!t.disposition?.forced, !!t.disposition?.hearing_impaired)
		})
	);
}
