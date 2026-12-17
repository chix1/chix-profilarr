<script lang="ts">
	import RuleGroup from './RuleGroup.svelte';
	import Button from '$ui/button/Button.svelte';
	import { blankGroup } from '$shared/chix/rules';
	import type { Settings, Secrets } from '$shared/chix/settings';
	export let config: Settings;
	export let keys: Secrets;
	export let profiles: { id: number; name: string }[];
	export let hasTMDB: boolean;
	export let hasTautulli: boolean;
	function add() {
		config.rules = [
			...config.rules,
			{
				name: 'Rule ' + (config.rules.length + 1),
				target: profiles[0]?.id ?? 0,
				priority: config.rules.length + 1,
				when: blankGroup(),
				enabled: true
			}
		];
	}
</script>

<section>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h2>Dynamic Profiles</h2>
			<p>
				Highest priority wins. Ties follow the order below. An unknown result holds the current
				profile.
			</p>
		</div>
		<Button text="Add rule" on:click={add} variant="primary" disabled={!profiles.length} />
	</div>
	{#if !profiles.length}<p>
			Connect an instance and sync at least one quality profile to begin.
		</p>{/if}
	{#each config.rules as rule, i}
		<div class="mt-4 border-t border-neutral-200 pt-4 dark:border-neutral-700">
			<div class="flex flex-wrap items-end gap-3">
				<label><input type="checkbox" bind:checked={rule.enabled} /> Active</label>
				<label class="grow">Rule name<input bind:value={rule.name} /></label>
				<label>Priority<input class="max-w-24" type="number" bind:value={rule.priority} /></label>
				<label
					>Target profile<select bind:value={rule.target}
						>{#each profiles as p}<option value={p.id}>{p.name}</option>{/each}</select
					></label
				>
				<Button
					text="Remove rule"
					variant="ghost"
					on:click={() => (config.rules = config.rules.filter((_, idx) => idx !== i))}
				/>
			</div>
			<RuleGroup bind:group={rule.when} />
			<div class="mt-3">
				<label
					><input
						type="checkbox"
						checked={!!rule.leave}
						on:change={(e) => (rule.leave = e.currentTarget.checked ? blankGroup() : undefined)}
					/> Hold this profile until these exit conditions match</label
				>
			</div>
			{#if rule.leave}<RuleGroup bind:group={rule.leave} />{/if}
		</div>
	{/each}
	<div class="mt-4 flex flex-wrap items-center gap-4">
		<label
			>Unmatched titles<select bind:value={config.fallback}
				><option value={0}>Leave unchanged</option>{#each profiles as p}<option value={p.id}
						>{p.name}</option
					>{/each}</select
			></label
		>
		<p>Separate list values with commas. Sizes use decimal GB.</p>
	</div>
</section>
<section>
	<h2>Scheduling and exclusions</h2>
	<div class="options">
		<label
			><input type="checkbox" bind:checked={config.enabled} /> Enable profile and replacement actions
			for this instance</label
		>
		<label
			><input type="checkbox" bind:checked={config.scheduled} /> Apply profile rules on schedule</label
		>
	</div>
	<div class="gridform">
		<label
			>Run interval in minutes<input type="number" min="1" bind:value={config.interval} /></label
		>
		<label
			>Cache lifetime in minutes<input type="number" min="1" bind:value={config.refresh} /></label
		>
		<label>Profile changes per run<input type="number" min="1" bind:value={config.perRun} /></label>
		<label
			>Profile changes per 24 hours<input type="number" min="1" bind:value={config.perDay} /></label
		>
		<label>Cooldown in hours<input type="number" min="1" bind:value={config.cooldownHours} /></label
		>
		<label
			>Excluded tags<input placeholder="pinned, archive" bind:value={config.excludedTags} /></label
		>
		<label
			>Excluded roots<input
				placeholder="/data/media/archive"
				bind:value={config.excludedRoots}
			/></label
		>
	</div>
	<p>
		Lock individual titles in Preview. A return to a previous profile is blocked for at least 30
		days.
	</p>
</section>
<section>
	<details>
		<summary>Optional metadata providers</summary>
		<div class="options">
			<label
				><input type="checkbox" bind:checked={config.tmdb} /> Include TMDB credits, keywords and production
				details</label
			>
		</div>
		<div class="gridform">
			<label
				>TMDB read token<input
					type="password"
					autocomplete="new-password"
					placeholder={hasTMDB ? 'Stored' : 'Use Profilarr token'}
					bind:value={keys.tmdb}
				/></label
			>
			<label>Tautulli URL<input type="url" bind:value={config.tautulliUrl} /></label>
			<label>Tautulli section ID<input type="number" bind:value={config.tautulliSection} /></label>
			<label
				>Tautulli API key<input
					type="password"
					autocomplete="new-password"
					placeholder={hasTautulli ? 'Stored' : 'Optional'}
					bind:value={keys.tautulli}
				/></label
			>
		</div>
		<p>
			Save before refreshing. Tautulli matches unique titles and years in the selected Plex section.
			This product uses the TMDB API but is not endorsed or certified by TMDB.
		</p>
	</details>
</section>
