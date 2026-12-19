<script lang="ts">
	import type { Metadata } from '$shared/chix/classification';
	export let detail: Record<string, unknown>;
	export let profileName: (id: number) => string;
	type Row = {
		visual?: string;
		audience?: string;
		relevance?: string;
		storage?: string;
		hours?: number;
		rule: string;
		reason: string;
		tier?: string;
		target: number;
		current: number;
		blocked: string;
		waiting: string;
	};
	$: row = detail.row as Row;
	$: reasons = (detail.reasons ?? { visual: [], audience: [] }) as {
		visual: string[];
		audience: string[];
	};
	$: m = (detail.metadata ?? {}) as Partial<Metadata>;
	$: trace = (detail.trace ?? []) as { name: string; result: boolean | null }[];
	$: chosen = trace.findIndex((r) => r.result !== false);
	const dates = (m: Partial<Metadata>) =>
		m.kind === 'movie'
			? [
					['Premiere', m.original],
					['Digital', m.digital],
					['Physical', m.physical]
				]
			: [
					['First aired', m.first],
					['Status', m.status],
					['Known episodes', m.episodes?.filter((e) => e.season > 0).length]
				];
</script>

<div class="mt-3 grid gap-4 rounded-xl bg-accent-500/10 p-4 md:grid-cols-2">
	<div>
		<h3>Visual Class · {row.visual}</h3>
		{#each reasons.visual as r}<p>{r}</p>{/each}
		<h3 class="mt-3">Audience Class · {row.audience}</h3>
		{#each reasons.audience as r}<p>{r}</p>{/each}
		<h3 class="mt-3">Relevance · {row.relevance}</h3>
		{#each dates(m) as [label, value]}<p>{label}: {value ?? 'unknown'}</p>{/each}
		<h3 class="mt-3">Storage · {row.storage}</h3>
		<p>
			{row.hours != null ? row.hours.toFixed(1) + ' hours of ordinary runtime' : 'Runtime unknown'}
		</p>
		{#if detail.error}<p class="text-amber-700 dark:text-amber-400">{detail.error}</p>{/if}
	</div>
	<div>
		<h3>Decision · {row.rule || 'No rule'}</h3>
		<p>
			{row.tier ? row.tier + ' · ' : ''}{profileName(row.current)} → {profileName(row.target)}
		</p>
		<p>{row.reason}</p>
		{#if row.blocked || row.waiting}<p>{row.blocked || row.waiting}</p>{/if}
		<h3 class="mt-3">Rules in order</h3>
		{#each trace as r, i}
			<p class={i === chosen ? 'font-semibold text-neutral-900 dark:text-neutral-100' : ''}>
				{r.result === true ? '✓' : r.result === false ? '✗' : '?'}
				{r.name}{i === chosen
					? r.result
						? ' · selected'
						: ' · unknown metadata holds the profile'
					: i > chosen && chosen >= 0
						? ' · not reached'
						: ''}
			</p>
		{/each}
		<h3 class="mt-3">Metadata</h3>
		<p>
			TMDB {m.tmdbId ?? '–'} · IMDb {m.imdbId ?? '–'}{m.tvdbId ? ' · TVDb ' + m.tvdbId : ''} · Language
			{m.language ?? '–'} · Countries {m.countries?.join(', ') || '–'}
		</p>
		<p>Genre IDs {m.genres?.join(', ') || '–'} · {m.keywords?.length ?? 0} TMDB keywords</p>
	</div>
</div>
