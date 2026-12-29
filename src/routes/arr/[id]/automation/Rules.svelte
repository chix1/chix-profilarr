<script lang="ts">
	import NumberInput from '$ui/form/NumberInput.svelte';
	import Toggle from '$ui/toggle/Toggle.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import RuleGroup from './RuleGroup.svelte';
	import Button from '$ui/button/Button.svelte';
	import { blankGroup, type Rule } from '$shared/chix/rules';
	import type { Settings, Secrets } from '$shared/chix/settings';
	import { requirable } from '$shared/chix/language';
	import { tierKeys, type Kind } from '$shared/chix/classification';
	export let config: Settings;
	export let keys: Secrets;
	export let profiles: { id: number; name: string }[];
	export let hasTMDB: boolean;
	export let hasTautulli: boolean;
	export let kind: Kind;
	export let call: (
		action: string,
		extra?: Record<string, unknown>,
		prompt?: string
	) => Promise<unknown>;
	$: tiers = tierKeys.filter((k) => k.startsWith(kind === 'movie' ? 'movie_' : 'tv_'));
	const profileName = (id: number) => profiles.find((p) => p.id === id)?.name;
	const targetOf = (r: Rule) => (r.tier ? 'tier:' + r.tier : String(r.target));
	function retarget(r: Rule, value: string) {
		if (value.startsWith('tier:')) {
			r.tier = value.slice(5) as Rule['tier'];
			r.target = 0;
		} else {
			r.tier = undefined;
			r.target = Number(value);
		}
		config = config;
	}
	// New rules go first with the highest priority so they are not shadowed by a catch-all.
	function add() {
		config.rules = [
			{
				name: 'Rule ' + (config.rules.filter((r) => !r.baseline).length + 1),
				target: profiles[0]?.id ?? 0,
				tier: profiles.length ? undefined : tiers[0],
				priority: Math.max(0, ...config.rules.map((r) => r.priority)) + 10,
				when: blankGroup(),
				enabled: true
			},
			...config.rules
		];
	}
</script>

<section>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h2>Dynamic Profiles</h2>
			<p>
				Highest priority wins. Manual profile locks come first. An unknown result holds the current
				profile.
			</p>
		</div>
		<Button text="Add rule" on:click={add} variant="primary" />
	</div>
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
				<NativeChoice
					label="Target"
					value={targetOf(rule)}
					on:change={(e) => retarget(rule, (e.currentTarget as HTMLSelectElement).value)}
				>
					<optgroup label="Baseline tiers">
						{#each tiers as k}<option value={'tier:' + k}>
								{config.classification.tiers[k].name} · {profileName(
									config.classification.tiers[k].profile
								) ?? 'unmapped'}
							</option>{/each}
					</optgroup>
					<optgroup label="Quality profiles">
						{#each profiles as p}<option value={String(p.id)}>{p.name}</option>{/each}
					</optgroup>
				</NativeChoice>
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
		<NativeChoice label="Unmatched titles" bind:value={config.fallback}>
			<option value={0}>Leave unchanged</option>{#each profiles as p}<option value={p.id}>
					{p.name}
				</option>{/each}
		</NativeChoice>
		<p>Separate list values with commas. Sizes use decimal GB.</p>
	</div>
</section>
<section>
	<h2>Scheduling and exclusions</h2>
	<div class="options">
		<Toggle bind:checked={config.enabled} label="Enable profile changes for this instance" />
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
	<h2>Language</h2>
	<div class="gridform">
		<NativeChoice label="Only download this language" bind:value={config.language}>
			<option value="">As the quality profile says</option>
			{#each requirable as language}<option value={language}>{language}</option>{/each}
		</NativeChoice>
		<Toggle
			bind:checked={config.unknownGroups}
			label="Accept release groups the profile does not know"
		/>
		{#if config.language && kind === 'movie'}
			<Toggle
				bind:checked={config.checkAudio}
				label={`Replace dubbed movies without ${config.language} audio`}
			/>
		{/if}
	</div>
	{#if config.language}
		<div class="mt-4">
			<FormInput
				label={`Titles that are ${config.language} although Arr says otherwise, one per line`}
				name="config-nativeTitles"
				textarea
				rows={6}
				bind:value={config.nativeTitles}
			/>
		</div>
	{/if}
	<p>
		Applies to every quality profile on this instance only, the next time quality profiles are
		synced. A custom format refuses everything else. A release that names no language counts as the
		title's original language. Dubs count when the name says so, such as SWEDiSH, SWE.ENG or NORDiC.
		What MULTi means is set per indexer in Arr, as Multi Languages. Formats that refuse dubs, such
		as Not Original or English, count as 0 here. Unknown groups are accepted from score 0, and known
		better releases still come first. Arr takes the original language from its metadata, which is
		sometimes wrong. Releases named after a listed title, followed by a year or season, are
		accepted. NORDiC alone often means subtitles only, so NORDiC.ENG and SWEDiSH come first. When
		dubbed movies are checked, a file without the language is replaced with a release that names it.
		The old file is kept until the new one is downloaded, and nothing is removed from the download
		client.
	</p>
</section>
<section>
	<h2>Missing titles</h2>
	<div class="gridform">
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Searches per 24 hours, 0 is off</span><NumberInput
				name="config-missingPerDay"
				min={0}
				bind:value={config.missingPerDay}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Search again after · days</span><NumberInput
				name="config-missingDays"
				min={1}
				bind:value={config.missingDays}
			/>
		</div>
	</div>
	<p>
		Searches for monitored {kind === 'movie' ? 'movies' : 'series'} without a file, a few at a time and
		spread over the day. The best known come first. {kind === 'movie' ? 'Radarr' : 'Sonarr'} only takes
		what the profile accepts. Searches skip the delay profile.
		{#if kind !== 'movie' && config.sameGroup}Missing seasons come from the same release group when
			it has them. The rest are filled from other groups.{/if}
	</p>
</section>
<section>
	<h2>Controlled replacements</h2>
	<div class="options">
		<Toggle
			bind:checked={config.guardFiles}
			label="Only Upgrades may replace files that already exist"
		/>
		<Toggle bind:checked={config.newTitles} label="Set the profile of new titles within minutes" />
		<Toggle bind:checked={config.lockDecisions} label="Lock profile decisions" />
		{#if kind === 'movie'}
			<Toggle
				bind:checked={config.growCinematic}
				label="Cinematic movies may be replaced with a larger file"
			/>
		{:else}
			<Toggle
				bind:checked={config.sameGroup}
				label="Prefer the same release group for all seasons"
			/>
		{/if}
	</div>
	<p>
		Movies and episodes with a file stop being monitored in Arr. Missing and future ones stay
		monitored. Turning this off does not monitor them again.
	</p>
	<div class="gridform">
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Minutes between checks</span><NumberInput
				name="config-newMinutes"
				min={1}
				bind:value={config.newMinutes}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Searches for new titles per 24 hours</span><NumberInput
				name="config-newPerDay"
				min={0}
				bind:value={config.newPerDay}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Smallest saving in percent</span><NumberInput
				name="config-savePercent"
				min={0}
				bind:value={config.savePercent}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Smallest saving in GB</span><NumberInput
				name="config-saveGB"
				min={0}
				bind:value={config.saveGB}
			/>
		</div>
		<div class="min-w-0">
			<span class="mb-2 block font-medium">Replacements per movie or season, 0 for no limit</span
			><NumberInput name="config-maxReplace" min={0} bind:value={config.maxReplace} />
		</div>
		{#if kind === 'movie' || config.sameGroup}
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Titles tried per run before giving up</span
				><NumberInput name="config-maxTries" min={1} bind:value={config.maxTries} />
			</div>
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Try a title again after · days</span><NumberInput
					name="config-retryDays"
					min={1}
					bind:value={config.retryDays}
				/>
			</div>
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Fewest seeders</span><NumberInput
					name="config-minSeeders"
					min={0}
					bind:value={config.minSeeders}
				/>
			</div>
		{/if}
		{#if kind !== 'movie' && config.sameGroup}
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Score a season may give up to match the group · %</span
				><NumberInput
					name="config-groupScorePercent"
					min={0}
					bind:value={config.groupScorePercent}
				/>
			</div>
		{/if}
	</div>
	<p>
		A replacement must be accepted by the profile, score at least as much as the current file, stay
		within the tier's Max, save enough and have enough seeders. It never goes below 1080p unless the
		current file already is. {kind === 'movie' ? 'Only Cinematic movies may grow. ' : ''}When
		nothing fits, the file stays. A new title is searched for once, after its profile is set. A
		locked decision is reviewed once, a year after the premiere.
	</p>
	{#if kind !== 'movie' && config.sameGroup}
		<p>
			Upgrades looks at the packs for all seasons before it downloads any, and uses as few groups as
			possible. Only packs the profile accepts are used. Seasons that are still airing are left
			alone.
		</p>
	{/if}
	<Button
		text="Clear locked decisions"
		on:click={() =>
			call('reopen', {}, 'Clear all locked decisions and evaluate every title again?')}
	/>
</section>
<section>
	<h2>Metadata</h2>
	<div class="options">
		<Toggle
			bind:checked={config.tmdb}
			label="Fetch TMDB genres, keywords, release dates, episodes and credits"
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
		Arr metadata is used first. TMDB fills the gaps in small background batches and is cached. Save
		before refreshing. Tautulli matches unique titles and years in the selected Plex section. This
		product uses the TMDB API but is not endorsed or certified by TMDB.
	</p>
</section>
