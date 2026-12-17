import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { recordEvent } from '$lib/server/chix/protection.ts';
import { settings } from '$lib/server/chix/store.ts';
import { scheduleChix } from '$jobs/chixSchedule.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';

export const POST: RequestHandler = async ({ request, params, locals }) => {
	if (!locals.apiKey)
		return json({ error: 'Use a Subtitle Events write API key.' }, { status: 403 });
	const id = Number(params.id);
	const a = arrInstancesQueries.getById(id);
	if (!a?.enabled || !settings(id).config.protect)
		return json({ error: 'Protection disabled.' }, { status: 409 });
	if (!request.headers.get('content-type')?.includes('application/json'))
		return new Response(null, { status: 415 });
	try {
		const event = await request.json();
		if (event.eventType === 'Test') return json({ accepted: true });
		if (!['Download', 'Rename', 'MovieFileDelete', 'EpisodeFileDelete'].includes(event.eventType))
			return json({ ignored: true });
		const item = a.type === 'radarr' ? event.movie?.id : event.series?.id;
		const fingerprint = JSON.stringify([
			event.eventType,
			item,
			event.movieFile?.id,
			event.episodeFile?.id,
			event.downloadId,
			event.movieFile?.relativePath,
			event.episodeFile?.relativePath
		]);
		const accepted = recordEvent(id, item, fingerprint);
		if (accepted) scheduleChix(id, true);
		return json({ accepted }, { status: 202 });
	} catch {
		return json({ error: 'Invalid event.' }, { status: 400 });
	}
};
