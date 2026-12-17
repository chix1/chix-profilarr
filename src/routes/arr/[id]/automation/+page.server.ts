import { dashboard } from '$lib/server/chix/dashboard.ts';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = ({ params }) => ({ panel: dashboard(Number(params.id)) });
