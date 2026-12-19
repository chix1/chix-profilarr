<script lang="ts">
	import Toggle from '$ui/toggle/Toggle.svelte';
	import Num from './Num.svelte';
	import type { Classification, Kind } from '$shared/chix/classification';
	export let classification: Classification;
	export let kind: Kind;
	const cache = [
		['genres', 'Genres'],
		['keywords', 'Keywords'],
		['newRatings', 'Ratings · new titles'],
		['establishedRatings', 'Ratings · established titles'],
		['activeTV', 'Active series'],
		['endedTV', 'Ended series'],
		['newRelease', 'Release dates · new movies'],
		['establishedRelease', 'Release dates · established movies']
	] as const;
</script>

<section>
	<h2>Relevance</h2>
	<div class="gridform">
		<Num label="New for · days" name="new-days" min={1} bind:value={classification.newDays} />
		{#if kind === 'tv'}
			<Num
				label="Active if aired within · days"
				name="active-days"
				bind:value={classification.activeDays}
			/>
			<Num
				label="Active if next episode within · days"
				name="upcoming-days"
				bind:value={classification.upcomingDays}
			/>
		{/if}
	</div>
	<p>
		{kind === 'movie'
			? 'First digital release, then physical, then premiere. Re-releases never make a film new again.'
			: 'Ordinary episodes only. Specials and season 0 are ignored. Status alone never makes a series active.'}
	</p>
</section>
<section>
	<h2>Stability</h2>
	<div class="options">
		<Toggle
			bind:checked={classification.confirm}
			label="Require stable recommendations before changes"
		/>
	</div>
	<div class="gridform">
		<Num
			label="Upgrade confirmation · days"
			name="upgrade-days"
			bind:value={classification.upgradeDays}
		/>
		<Num
			label="Downgrade confirmation · days"
			name="downgrade-days"
			bind:value={classification.downgradeDays}
		/>
		<Num
			label="Initial assignment delay · days"
			name="initial-days"
			bind:value={classification.initialDays}
		/>
		<Num
			label="Rating hysteresis"
			name="rating-hysteresis"
			step={0.1}
			max={2}
			bind:value={classification.ratingHysteresis}
		/>
		<Num
			label="Vote hysteresis · share, 0.1 = 10 %"
			name="vote-hysteresis"
			step={0.01}
			max={0.99}
			bind:value={classification.voteHysteresis}
		/>
		<Num
			label="Evaluate every · hours"
			name="evaluation-hours"
			min={1}
			bind:value={classification.evaluationHours}
		/>
	</div>
	<p>
		Applies to rules that target a tier. A changed recommendation restarts the count. Missing
		metadata pauses it and keeps the current profile. Selecting titles in Preview applies them
		without waiting.
	</p>
</section>
<section>
	<h2>TMDB cache · days</h2>
	<div class="gridform">
		{#each cache as [key, label]}
			<Num {label} name={'cache-' + key} step={0.5} bind:value={classification.cacheDays[key]} />
		{/each}
	</div>
	<p>Daily re-evaluation runs on cached metadata. Verified keyword IDs are kept permanently.</p>
</section>
