<script lang="ts">
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import Button from '$ui/button/Button.svelte';
	import Num from './Num.svelte';
	import {
		classificationDefaults,
		databases,
		tierKeys,
		type Classification,
		type Kind,
		type TierKey
	} from '$shared/chix/classification';
	import type { TierStatus } from '$lib/server/chix/tiers';
	export let classification: Classification;
	export let kind: Kind;
	export let profiles: { id: number; name: string }[];
	export let status: Record<string, TierStatus> = {};
	const seed = classificationDefaults().tiers;
	const valueOf = (k: TierKey, c: Classification) => {
		const t = c.tiers[k];
		return t.profile > 0 ? String(t.profile) : t.source ? 'default' : 'none';
	};
	function choose(k: TierKey, value: string) {
		const t = classification.tiers[k];
		if (value === 'default') {
			t.profile = 0;
			t.source = seed[k].source;
		} else if (value === 'none') {
			t.profile = 0;
			t.source = null;
		} else t.profile = Number(value);
		classification = classification;
	}
	const sourceLabel = (k: TierKey) => {
		const src = seed[k].source;
		return src ? `${databases[src.database].name} · ${src.profile}` : 'none';
	};
	const warn = (s?: TierStatus) =>
		!!s && ['missing-database', 'missing-profile', 'gone'].includes(s.state);
	$: keys = tierKeys.filter((k) => k.startsWith(kind === 'movie' ? 'movie_' : 'tv_'));
	const name = (id: number) => profiles.find((p) => p.id === id)?.name ?? '#' + id;
	$: locks = Object.entries(classification.locks);
</script>

<section>
	<h2>Tiers</h2>
	<p>
		Each tier defaults to a profile from a linked database. Choose another profile to override it.
		Unmapped tiers are previewed but never applied.
	</p>
	{#each keys as k}
		<div
			class="mt-3 grid grid-cols-2 items-end gap-3 border-t border-neutral-200 pt-3 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_2fr] dark:border-neutral-700"
		>
			<FormInput label="Name" name={'tier-name-' + k} bind:value={classification.tiers[k].name} />
			<NativeChoice label="Resolution" bind:value={classification.tiers[k].resolution}>
				<option value={720}>720p</option><option value={1080}>1080p</option><option value={2160}>
					2160p
				</option>
			</NativeChoice>
			<Num
				label="Min GB/h"
				name={'tier-min-' + k}
				step={0.1}
				bind:value={classification.tiers[k].min}
			/>
			<Num
				label="Target GB/h"
				name={'tier-target-' + k}
				step={0.1}
				bind:value={classification.tiers[k].target}
			/>
			<Num
				label="Max GB/h"
				name={'tier-max-' + k}
				step={0.1}
				bind:value={classification.tiers[k].max}
			/>
			<div class="min-w-0">
				<NativeChoice
					label="Quality Profile"
					value={valueOf(k, classification)}
					on:change={(e) => choose(k, (e.currentTarget as HTMLSelectElement).value)}
				>
					<option value="default">Default · {sourceLabel(k)}</option>
					<option value="none">Not mapped</option>
					{#each profiles as p}<option value={String(p.id)}>{p.name}</option>{/each}
				</NativeChoice>
				{#if status[k]}<p
						class={'mt-1 text-xs ' + (warn(status[k]) ? 'text-amber-700 dark:text-amber-400' : '')}
					>
						{status[k].label}
					</p>{/if}
			</div>
		</div>
	{/each}
	<p class="mt-3">
		Sizes are decimal GB per hour. With Controlled replacements, Upgrades picks movies within Max,
		and goes above it only as set under Rules. Limits in Arr are set under Quality Definitions.
	</p>
</section>
<section>
	<h2>Storage budgets</h2>
	<div class="gridform">
		{#if kind === 'movie'}
			<Num
				label="Maximum movie estimate · GB"
				name="max-movie-gb"
				bind:value={classification.maxMovieGB}
			/>
		{:else}
			<Num
				label="Maximum Cinematic runtime · hours"
				name="max-tv-hours"
				bind:value={classification.maxTVHours}
			/>
			<Num
				label="Maximum Cinematic budget · GB"
				name="max-tv-gb"
				bind:value={classification.maxTVGB}
			/>
		{/if}
	</div>
	{#if kind === 'tv'}<p>
			Rules use “Within Cinematic budget”: known runtime within the limit and estimated size within
			the budget.
		</p>{/if}
</section>
<section>
	<h2>Profile locks</h2>
	{#each locks as [identity, id]}
		<div class="options">
			<span class="font-mono">{identity}</span><span>→ {name(id)}</span><Button
				size="xs"
				variant="ghost"
				text="Remove"
				on:click={() => {
					delete classification.locks[identity];
					classification = classification;
				}}
			/>
		</div>
	{:else}<p>No locked titles. Lock a title to a profile from Preview.</p>{/each}
</section>
