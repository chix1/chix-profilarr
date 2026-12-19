import { adaptiveSettings } from '$lib/server/chix/adaptive.ts';
import { state } from '$lib/server/chix/store.ts';
import type { Saved } from '$lib/server/chix/adaptive.ts';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = ({ params }) => ({
	adaptive: adaptiveSettings(Number(params.id)),
	copies: state<Saved[]>(Number(params.id), 'adaptive:copies', [])
});
