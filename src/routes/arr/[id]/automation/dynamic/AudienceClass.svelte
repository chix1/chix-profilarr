<script lang="ts">
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import Toggle from '$ui/toggle/Toggle.svelte';
	import Button from '$ui/button/Button.svelte';
	import Num from './Num.svelte';
	import { awardCategories, type Classification, type Kind } from '$shared/chix/classification';
	export let classification: Classification;
	export let kind: Kind;
	const sources = [
		['imdb', 'IMDb'],
		['tmdb', 'TMDB']
	] as const;
	const csv = (s: string) =>
		s
			.split(',')
			.map((x) => x.trim())
			.filter(Boolean);
</script>

<section>
	<h2>Audience Class</h2>
	<p>
		IMDb is used when both rating and votes are valid, otherwise TMDB. Sources are never mixed. All
		limits are inclusive.
	</p>
	{#each sources as [source, label]}
		<h3 class="mt-4">{label}</h3>
		{#each classification.thresholds[kind][source] as _, i}
			<div class="grid grid-cols-3 items-end gap-3 md:max-w-2xl">
				<NativeChoice
					label="Class"
					hideLabel={i > 0}
					bind:value={classification.thresholds[kind][source][i].class}
				>
					<option value="EXCEPTIONAL">Exceptional</option><option value="HIGH">High</option><option
						value="NORMAL"
					>
						Normal
					</option>
				</NativeChoice>
				<Num
					label="Rating ≥"
					hideLabel={i > 0}
					name={`th-${source}-${i}-rating`}
					step={0.1}
					max={10}
					bind:value={classification.thresholds[kind][source][i].rating}
				/>
				<Num
					label="Votes ≥"
					hideLabel={i > 0}
					name={`th-${source}-${i}-votes`}
					bind:value={classification.thresholds[kind][source][i].votes}
				/>
			</div>
		{/each}
		<p class="text-xs">Remaining valid ratings are Low. Missing ratings are Unknown, never Low.</p>
	{/each}
</section>
<section>
	<h2>Alternative qualification</h2>
	<p>Raises the class to at least High after the normal thresholds.</p>
	{#each sources as [source, label]}
		<h3 class="mt-4">{label}</h3>
		{#each classification.alternatives[kind][source] as _, i}
			<div class="flex flex-wrap items-end gap-3">
				<Num
					label="Rating ≥"
					name={`alt-${source}-${i}-rating`}
					step={0.1}
					max={10}
					bind:value={classification.alternatives[kind][source][i].rating}
				/>
				<Num
					label="Votes ≥"
					name={`alt-${source}-${i}-votes`}
					bind:value={classification.alternatives[kind][source][i].votes}
				/>
				<Button
					size="xs"
					variant="ghost"
					text="Remove"
					on:click={() =>
						(classification.alternatives[kind][source] = classification.alternatives[kind][
							source
						].filter((_, x) => x !== i))}
				/>
			</div>
		{/each}
		<Button
			size="xs"
			text={'Add ' + label + ' rule'}
			on:click={() =>
				(classification.alternatives[kind][source] = [
					...classification.alternatives[kind][source],
					{ rating: 8, votes: 1000 }
				])}
		/>
	{/each}
</section>
<section>
	<h2>Regional vote adjustment</h2>
	<p>
		Vote requirements are multiplied once, also for alternative rules. Rating limits stay the same.
	</p>
	{#each classification.regions as r, i}
		<div class="flex flex-wrap items-end gap-3">
			<FormInput
				label="Original languages"
				name={'region-lang-' + i}
				placeholder="sv"
				value={r.languages.join(', ')}
				on:input={(e) =>
					(classification.regions[i].languages = csv(e.detail).map((x) => x.toLowerCase()))}
			/>
			<FormInput
				label="Origin countries"
				name={'region-country-' + i}
				placeholder="SE"
				value={r.countries.join(', ')}
				on:input={(e) =>
					(classification.regions[i].countries = csv(e.detail).map((x) => x.toUpperCase()))}
			/>
			<Num
				label="Vote multiplier"
				name={'region-mult-' + i}
				step={0.05}
				max={1}
				bind:value={classification.regions[i].multiplier}
			/>
			<Button
				size="xs"
				variant="ghost"
				text="Remove"
				on:click={() => (classification.regions = classification.regions.filter((_, x) => x !== i))}
			/>
		</div>
	{/each}
	<Button
		size="xs"
		text="Add region"
		on:click={() =>
			(classification.regions = [
				...classification.regions,
				{ languages: [], countries: [], multiplier: 0.2 }
			])}
	/>
</section>
<section>
	<h2>Awards</h2>
	<p>
		Optional. Only verified wins with a source count. Visual awards raise Visual Class, top-title
		awards raise Audience Class to at least High. TV awards never bypass the storage budget.
	</p>
	{#each classification.awards as a, i}
		{#if a.kind === kind}
			<div
				class="flex flex-wrap items-end gap-3 border-t border-neutral-200 pt-2 dark:border-neutral-700"
			>
				<Num label="TMDB ID" name={'award-id-' + i} bind:value={classification.awards[i].tmdbId} />
				<NativeChoice label="Category" bind:value={classification.awards[i].category}>
					{#each awardCategories.filter((x) => (kind === 'tv') === x.startsWith('Emmy')) as cat}<option
							value={cat}
						>
							{cat}
						</option>{/each}
				</NativeChoice>
				<FormInput
					label="Source"
					name={'award-source-' + i}
					placeholder="Link or reference"
					bind:value={classification.awards[i].source}
				/>
				<Toggle label="Verified win" bind:checked={classification.awards[i].verified} />
				<Button
					size="xs"
					variant="ghost"
					text="Remove"
					on:click={() => (classification.awards = classification.awards.filter((_, x) => x !== i))}
				/>
			</div>
		{/if}
	{/each}
	<Button
		size="xs"
		text="Add award"
		on:click={() =>
			(classification.awards = [
				...classification.awards,
				{
					tmdbId: 1,
					kind,
					category: kind === 'tv' ? 'Emmy – Cinematography' : 'Academy Award – Cinematography',
					source: '',
					verified: false
				}
			])}
	/>
</section>
