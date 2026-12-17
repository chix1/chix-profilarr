<script lang="ts">
	import NumberInput from '$ui/form/NumberInput.svelte';
	import Toggle from '$ui/toggle/Toggle.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import NativeChoice from '$ui/form/NativeChoice.svelte';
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
				<Toggle bind:checked={rule.enabled} label="Active" />
				<FormInput label="Rule name" name={'rule-name-' + i} bind:value={rule.name} />
				<div class="min-w-0">
					<span class="mb-2 block font-medium">Priority</span><NumberInput
						name={'rule-priority-' + i}
						bind:value={rule.priority}
					/>
				</div>
				<NativeChoice label="Target profile" bind:value={rule.target}
					>{#each profiles as p}<option value={p.id}>{p.name}</option>{/each}</NativeChoice
				>
				<Button
					text="Remove rule"
					variant="ghost"
					on:click={() => (config.rules = config.rules.filter((_, idx) => idx !== i))}
				/>
			</div>
			<RuleGroup prefix={'enter-' + i} bind:group={rule.when} />
			<div class="mt-3">
				<Toggle
					checked={!!rule.leave}
					on:change={(e) => (rule.leave = e.detail ? blankGroup() : undefined)}
					label="Hold this profile until these exit conditions match"
				/>
			</div>
			{#if rule.leave}<RuleGroup prefix={'leave-' + i} bind:group={rule.leave} />{/if}
		</div>
	{/each}
	<div class="mt-4 flex flex-wrap items-center gap-4">
		<NativeChoice label="Unmatched titles" bind:value={config.fallback}
			><option value={0}>Leave unchanged</option>{#each profiles as p}<option value={p.id}
					>{p.name}</option
				>{/each}</NativeChoice
		>
		<p>Separate list values with commas. Sizes use decimal GB.</p>
	</div>
</section>
<section>
	<h2>Scheduling and exclusions</h2>
	<div class="options">
		<Toggle
			bind:checked={config.enabled}
			label="Enable profile and replacement actions for this instance"
		/>
		<Toggle bind:checked={config.scheduled} label="Apply profile rules on schedule" />
	</div>
	<div class="gridform">
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Run interval in minutes</span><NumberInput
				name="config-interval"
				min={1}
				bind:value={config.interval}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Cache lifetime in minutes</span><NumberInput
				name="config-refresh"
				min={1}
				bind:value={config.refresh}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Profile changes per run</span><NumberInput
				name="config-perRun"
				min={1}
				bind:value={config.perRun}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Profile changes per 24 hours</span><NumberInput
				name="config-perDay"
				min={1}
				bind:value={config.perDay}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Cooldown in hours</span><NumberInput
				name="config-cooldownHours"
				min={1}
				bind:value={config.cooldownHours}
			/>
		</div>
		<FormInput
			label="Excluded tags"
			name="config-excludedTags"
			placeholder="pinned, archive"
			bind:value={config.excludedTags}
		/>
		<FormInput
			label="Excluded roots"
			name="config-excludedRoots"
			placeholder="/data/media/archive"
			bind:value={config.excludedRoots}
		/>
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
			<Toggle
				bind:checked={config.tmdb}
				label="Include TMDB credits, keywords and production details"
			/>
		</div>
		<div class="gridform">
			<FormInput
				label="TMDB read token"
				name="keys-tmdb"
				type="password"
				autocomplete="new-password"
				placeholder={hasTMDB ? 'Stored' : 'Use Profilarr token'}
				bind:value={keys.tmdb}
			/>
			<FormInput
				label="Tautulli URL"
				name="config-tautulliUrl"
				type="url"
				bind:value={config.tautulliUrl}
			/>
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Tautulli section ID</span><NumberInput
					name="config-tautulliSection"
					bind:value={config.tautulliSection}
				/>
			</div>
			<FormInput
				label="Tautulli API key"
				name="keys-tautulli"
				type="password"
				autocomplete="new-password"
				placeholder={hasTautulli ? 'Stored' : 'Optional'}
				bind:value={keys.tautulli}
			/>
		</div>
		<p>
			Save before refreshing. Tautulli matches unique titles and years in the selected Plex section.
			This product uses the TMDB API but is not endorsed or certified by TMDB.
		</p>
	</details>
</section>
