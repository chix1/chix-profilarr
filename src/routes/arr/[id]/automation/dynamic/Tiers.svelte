<script lang="ts">
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import Button from '$ui/button/Button.svelte';
	import Num from './Num.svelte';
	import { tierKeys, type Classification, type Kind } from '$shared/chix/classification';
	export let classification: Classification;
	export let kind: Kind;
	export let profiles: { id: number; name: string }[];
	$: keys = tierKeys.filter((k) => k.startsWith(kind === 'movie' ? 'movie_' : 'tv_'));
	const name = (id: number) => profiles.find((p) => p.id === id)?.name ?? '#' + id;
	$: locks = Object.entries(classification.locks);
</script>

<section>
	<h2>Tiers</h2>
	<p>
		Map each tier to a Quality Profile in this instance. Unmapped tiers are previewed but never
		applied.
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
			<NativeChoice label="Quality Profile" bind:value={classification.tiers[k].profile}>
				<option value={0}>Unmapped</option>{#each profiles as p}<option value={p.id}>
						{p.name}
					</option>{/each}
			</NativeChoice>
		</div>
	{/each}
	<p class="mt-3">Sizes are decimal GB per hour, used for estimates and budgets, not Arr limits.</p>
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
