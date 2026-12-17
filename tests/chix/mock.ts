// Disposable service on the CI compose network. No media or external services.
let current = 1,
	edits = 0,
	grabs = 0;
Deno.serve({ port: 7878 }, async (req) => {
	const path = new URL(req.url).pathname.replace('/api/v3', '');
	const movie = {
		title: 'Paper Moon Fixture',
		id: 10,
		qualityProfileId: current,
		hasFile: true,
		tmdbId: 20,
		monitored: true,
		runtime: 120,
		genres: ['Drama'],
		tags: []
	};
	const quality = { quality: { id: 5, name: 'HD', resolution: 1080 } };
	const profile = {
		formatItems: [],
		minFormatScore: 0,
		cutoffFormatScore: 5000,
		upgradeAllowed: true,
		cutoff: 5,
		items: [{ quality: quality.quality, allowed: true }]
	};
	const json = Response.json;
	switch (path) {
		case '/system/status':
			return json({ appName: 'Radarr', version: '6.0.0' });
		case '/api':
			return json({ current: 'v3' });
		case '/qualityprofile':
			return json([
				{ ...profile, id: 1, name: 'HD' },
				{ ...profile, id: 2, name: 'Economy' }
			]);
		case '/movie':
			return json([movie]);
		case '/movie/10':
			return json(movie);
		case '/moviefile': {
			const newer = await Deno.stat('/data/media/Imported.mkv').catch(() => null);
			const original = await Deno.stat('/data/media/Movie.mkv').catch(() => null);
			return json([
				{
					id: newer ? 31 : 30,
					movieId: 10,
					size: newer?.size ?? original?.size ?? 28e9,
					path: newer ? '/data/media/Imported.mkv' : '/data/media/Movie.mkv',
					quality,
					customFormats: [],
					customFormatScore: 0
				}
			]);
		}
		case '/movie/editor': {
			const body = await req.json();
			if (req.method !== 'PUT' || body.movieIds?.[0] !== 10)
				return new Response(null, { status: 400 });
			current = body.qualityProfileId;
			edits++;
			return json([movie]);
		}
		case '/release': {
			if (req.method === 'POST') {
				grabs++;
				return json({});
			}
			return json([
				{
					title: 'Approved HEVC fixture',
					mappedMovieId: 10,
					quality,
					customFormatScore: 2500,
					size: 12e9,
					approved: true,
					rejected: false,
					temporarilyRejected: false,
					downloadAllowed: true,
					rejections: [],
					indexerId: 2,
					guid: 'test-release'
				}
			]);
		}
		case '/queue':
			return json({ records: [], totalRecords: 0 });
		case '/counts':
			return json({ edits, grabs, current });
		default:
			return json([]);
	}
});
