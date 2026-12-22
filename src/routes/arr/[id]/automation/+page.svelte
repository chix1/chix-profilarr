<script lang="ts">
	import Toggle from '$ui/toggle/Toggle.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import type { preview } from '$lib/server/chix/profiles';
	import { fieldSpec, type Field } from '$shared/chix/rules';
	import { formatDateTime } from '$shared/utils/dates';
	import Button from '$ui/button/Button.svelte';
	import StickyCard from '$ui/card/StickyCard.svelte';
	import PageMeta from '$ui/meta/PageMeta.svelte';
	import Save from '@lucide/svelte/icons/save';
	import Eye from '@lucide/svelte/icons/eye';
	import Rules from './Rules.svelte';
	import Baseline from './dynamic/Baseline.svelte';
	import Tiers from './dynamic/Tiers.svelte';
	import VisualClass from './dynamic/VisualClass.svelte';
	import AudienceClass from './dynamic/AudienceClass.svelte';
	import Timing from './dynamic/Timing.svelte';
	import Explanation from './dynamic/Explanation.svelte';
	import type { summary as summarize } from '$lib/server/chix/profiles';
	import { visuals } from '$shared/chix/classification';
	import { exactBytes, formatBytes, fromGB } from '$shared/utils/bytes';
	import type { TierStatus } from '$lib/server/chix/tiers';
	export let data: PageData;
	type Row = ReturnType<typeof preview>[number];
	let panel = data.panel,
		config = structuredClone(panel.config);
	let keys = { tmdb: '', tautulli: '' };
	let tierStatus: Record<string, TierStatus> = {};
	let profiles: { id: number; name: string }[] = [];
	const tabs = ['Dynamic Profiles', 'Preview', 'Storage Overview', 'Activity'];
	const kind = data.instance.type === 'sonarr' ? ('tv' as const) : ('movie' as const);
	const sections = ['Rules', 'Tiers', 'Visual Class', 'Audience Class', 'Timing & stability'];
	let section = 0,
		summary: ReturnType<typeof summarize> | undefined,
		detail: Record<string, unknown> | undefined,
		direction = '',
		tierFilter = '';
	let tab = 0,
		busy = false,
		notice = '',
		failed = false;
	let sizeFilter = '';
	let rows: Row[] = [],
		selected: number[] = [],
		filter = '',
		page = 0,
		changesOnly = false;
	let overrides: Record<number, number> = {},
		previewed = '',
		time = 0;
	const date = (n: number) => formatDateTime(new Date(n).toISOString(), data.timezone ?? 'UTC');
	const size = (n?: number | null) => formatBytes(n);
	const name = (id: number, ps = profiles) => ps.find((p) => p.id === id)?.name ?? '#' + id;
	$: dirty =
		JSON.stringify(config) !== JSON.stringify(panel.config) || Object.values(keys).some(Boolean);
	$: stale = dirty || previewed !== JSON.stringify(config);
	$: filtered = rows.filter(
		(t) =>
			(!changesOnly || t.current !== t.target) &&
			(!direction || t.direction === direction) &&
			(!sizeFilter || t.sizeBand === sizeFilter) &&
			(!tierFilter || t.tier === tierFilter) &&
			t.title.toLowerCase().includes(filter.toLowerCase())
	);
	$: tierNames = [...new Set(rows.map((r) => r.tier).filter(Boolean))] as string[];
	/** Values in decimal GB, such as estimates, shown in the best unit. */
	const gb = (n?: number, signed = false) =>
		n == null ? 'Unknown' : formatBytes(fromGB(n), { signed });
	const gbTip = (n?: number) => (n == null ? '' : exactBytes(fromGB(n)));
	$: visible = filtered.slice(page * 40, page * 40 + 40);
	$: locked = busy || panel.paused;
	$: total = panel.instances.reduce((a, b) => a + (b.bytes ?? 0), 0);
	onMount(() => {
		void call('profiles');
	});
	async function call(action: string, extra: Record<string, unknown> = {}, prompt = '') {
		if (busy || (prompt && !confirm(prompt))) return;
		busy = true;
		notice = '';
		failed = false;
		try {
			const res = await fetch(`/arr/${data.instance.id}/automation/control`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'X-Chix': '1' },
				body: JSON.stringify({
					action,
					revision: panel.revision,
					confirmed: !!prompt,
					...extra
				})
			});
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? 'Action failed');
			// profiles can store default tier mappings, which bumps the revision.
			const writes = ['save', 'lock', 'catalog', 'visual', 'profileLock', 'profiles'];
			if (body.panel.revision !== panel.revision && !writes.includes(action))
				throw new Error('Settings changed elsewhere. Reload before continuing.');
			panel = body.panel;
			notice = body.notice;
			if (body.profiles) profiles = body.profiles;
			if (body.tiers) tierStatus = body.tiers;
			if (writes.includes(action) && (action !== 'profiles' || !dirty)) {
				config = structuredClone(panel.config);
				keys = { tmdb: '', tautulli: '' };
			}
			if (body.copy) {
				config = { ...config, rules: body.copy.rules, classification: body.copy.classification };
				section = 0;
			}
			if (body.detail) detail = body.detail;
			// Show the effect of a new override or lock right away.
			if (['visual', 'profileLock'].includes(action) && time) setTimeout(() => review(), 0);
			if (['save', 'lock', 'apply', 'override'].includes(action)) {
				selected = [];
				rows = [];
				previewed = '';
				time = 0;
				summary = undefined;
				detail = undefined;
			}
			if (action === 'preview') {
				rows = body.rows;
				summary = body.summary;
				detail = undefined;
				time = body.time;
				page = 0;
				previewed = JSON.stringify(config);
				selected = [];
				tab = 1;
			}
		} catch (e) {
			failed = true;
			notice = e instanceof Error ? e.message : 'Request failed';
		} finally {
			busy = false;
		}
	}
	function review(fresh = false) {
		return call('preview', { config, fresh });
	}
	function save() {
		return call(
			'save',
			{ config, keys },
			'Save these settings and activate any selected schedules for this instance?'
		);
	}
	function change(list: Row[], target?: number) {
		const choices = list.map((r) => ({
			id: r.id,
			external: r.external,
			current: r.current,
			target: target ?? r.target
		}));
		return call(
			target ? 'override' : 'apply',
			{ choices },
			target
				? `Manually assign ${name(target)} to ${list[0].title}? This bypasses the cooldown.`
				: `Assign the proposed profiles to ${list.length} selected titles?`
		);
	}
	// Overrides and locks are saved immediately, so unsaved edits must not be discarded by them.
	function exception(action: string, t: Row, value: string | number, prompt: string) {
		if (dirty) {
			failed = true;
			notice = 'Save or discard your settings changes first.';
			rows = [...rows];
			return;
		}
		return call(action, { identity: t.external || 'arr:' + t.id, value }, prompt);
	}
	function inspect(id: number) {
		const row = rows.find((r) => r.id === id);
		if (!row) return;
		filter = row.title;
		sizeFilter = '';
		changesOnly = false;
		page = 0;
		tab = 1;
	}
</script>

<PageMeta title={data.instance.name + ' · Automation'} />
<div class="chix text-sm text-neutral-900 dark:text-neutral-100">
	<StickyCard position="top">
		<div slot="left">
			<h1 class="text-xl font-semibold">Automation</h1>
			<p>
				{panel.paused
					? 'Paused across all instances'
					: panel.config.enabled
						? panel.config.scheduled
							? 'Profile changes on schedule'
							: 'Profile changes from Preview only'
						: 'Profile changes off'}
			</p>
		</div>
		<div slot="right" class="flex flex-wrap gap-2">
			<Button
				text={panel.paused ? 'Resume all' : 'Pause all'}
				disabled={busy}
				on:click={() =>
					call(
						'pause',
						{ pause: !panel.paused },
						panel.paused
							? 'Resume Chix schedules on all instances?'
							: 'Pause Chix automation on all instances?'
					)}
			/>
			<Button icon={Eye} text="Preview" disabled={busy} on:click={() => review()} />
			<Button
				icon={Save}
				text="Save settings"
				variant="primary"
				disabled={!dirty || busy}
				on:click={save}
			/>
		</div>
	</StickyCard>
	<div class="mb-5 flex flex-wrap gap-1 border-b border-neutral-200 dark:border-neutral-700">
		{#each tabs as text, i}
			<Button {text} variant={i === tab ? 'primary' : 'ghost'} on:click={() => (tab = i)} />
		{/each}
	</div>
	{#if busy || notice || dirty}
		<div
			role="status"
			class="mb-4 rounded-lg px-4 py-3 {failed
				? 'bg-red-500/10 text-red-600 dark:text-red-300'
				: 'bg-accent-500/10'}"
		>
			{busy ? 'Working…' : notice}{dirty ? ' · Unsaved settings' : ''}
		</div>
	{/if}
	<fieldset disabled={busy}>
		{#if tab === 0}
			<Baseline
				bind:config
				{kind}
				copies={panel.copies}
				progress={panel.tmdbProgress}
				tmdb={config.tmdb}
				{dirty}
				{busy}
				timezone={data.timezone ?? 'UTC'}
				{call}
				review={() => review()}
			/>
			<div class="mb-4 flex flex-wrap gap-1">
				{#each sections as text, i}
					<Button
						size="xs"
						{text}
						variant={i === section ? 'primary' : 'ghost'}
						on:click={() => (section = i)}
					/>
				{/each}
			</div>
			{#if section === 0}
				<Rules
					bind:config
					bind:keys
					{kind}
					{profiles}
					hasTMDB={panel.hasTMDB}
					hasTautulli={panel.hasTautulli}
					{call}
				/>
			{:else if section === 1}
				<Tiers bind:classification={config.classification} {kind} {profiles} status={tierStatus} />
			{:else if section === 2}
				<VisualClass bind:classification={config.classification} {kind} />
			{:else if section === 3}
				<AudienceClass bind:classification={config.classification} {kind} />
			{:else}
				<Timing bind:classification={config.classification} {kind} />
			{/if}
		{:else if tab === 1}
			<section>
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div>
						<h2>Assignment preview</h2>
						<p>
							{time ? date(time) + ' · ' : ''}Preview reads the library. It makes no profile,
							download, tag or file changes.
						</p>
					</div>
					<Button text="Refresh from Arr" on:click={() => review(true)} />
				</div>
				{#if time && summary}
					<div class="gridform">
						<div>
							<span class="text-xs">Evaluated</span>
							<h2>{summary.total}</h2>
						</div>
						<div>
							<span class="text-xs">Current size</span>
							<h2 title={gbTip(summary.currentGB)}>{gb(summary.currentGB)}</h2>
						</div>
						<div>
							<span class="text-xs">Estimated target · {summary.estimatedTitles} titles</span>
							<h2 title={gbTip(summary.estimatedGB)}>{gb(summary.estimatedGB)}</h2>
						</div>
						<div>
							<span class="text-xs">Estimated difference</span>
							<h2 title={gbTip(summary.differenceGB)}>{gb(summary.differenceGB, true)}</h2>
						</div>
						<div>
							<span class="text-xs">Upgrades · downgrades</span>
							<h2>{summary.upgrades} · {summary.downgrades}</h2>
						</div>
						<div>
							<span class="text-xs">Unchanged</span>
							<h2>{summary.unchanged}</h2>
						</div>
						<div>
							<span class="text-xs">Pending confirmation</span>
							<h2>{summary.pending}</h2>
						</div>
						<div>
							<span class="text-xs">Locked</span>
							<h2>{summary.locked}</h2>
						</div>
						<div>
							<span class="text-xs">Insufficient metadata</span>
							<h2>{summary.insufficient}</h2>
						</div>
						<div>
							<span class="text-xs">Unmapped tier</span>
							<h2>{summary.unmapped}</h2>
						</div>
					</div>
					<p>
						{Object.entries(summary.profiles)
							.map(([k, n]) => `${k} ${n}`)
							.join(' · ')} · Estimates use tier targets and are not actual file sizes.
					</p>
					<p class="text-sm">
						Title budgets · {rows.filter((r) => r.sizeBand === 'above').length} above maximum ·
						{rows.filter((r) => r.sizeBand === 'within').length} within range ·
						{rows.filter((r) => r.sizeBand === 'below').length} below minimum ·
						{rows.filter((r) => r.sizeBand === 'unknown').length} not measurable.
						Series use total runtime and current storage across all episodes. Incomplete
						series can appear small. These comparisons do not control downloads.
					</p>
				{/if}
				{#if time}
					<div class="options">
						<NativeChoice
							label="Direction"
							hideLabel
							bind:value={direction}
							on:change={() => (page = 0)}
						>
							<option value="">All directions</option><option value="upgrade">
								Upgrades
							</option><option value="downgrade">Downgrades</option><option value="unchanged">
								Unchanged
							</option><option value="unclassified">Other profiles</option>
						</NativeChoice>
						<NativeChoice
							label="Recommended tier"
							hideLabel
							bind:value={tierFilter}
							on:change={() => (page = 0)}
						>
							<option value="">All tiers</option>{#each tierNames as n}<option value={n}>
									{n}
								</option>{/each}
						</NativeChoice>
						<NativeChoice
							label="Size against tier budget"
							hideLabel
							bind:value={sizeFilter}
							on:change={() => {
								page = 0;
								selected = [];
							}}
						>
							<option value="">All sizes</option>
							<option value="above">Above maximum</option>
							<option value="within">Within range</option>
							<option value="below">Below minimum</option>
							<option value="unknown">Not measurable</option>
						</NativeChoice>
						<FormInput
							name="filter-titles"
							hideLabel
							label="Filter titles"
							placeholder="Find a title"
							bind:value={filter}
							on:input={() => (page = 0)}
						/>
						<Toggle
							bind:checked={changesOnly}
							on:change={() => (page = 0)}
							label="Proposed changes only"
						/>
						<Button
							text="Select eligible page"
							disabled={stale || locked}
							on:click={() =>
								(selected = visible
									.filter((r) => !r.blocked)
									.slice(0, Math.min(config.perRun, config.perDay - panel.changes))
									.map((r) => r.id))}
						/>
						<Button
							text={`Apply selected (${selected.length})`}
							variant="primary"
							disabled={stale || locked || !selected.length}
							on:click={() => change(rows.filter((r) => selected.includes(r.id)))}
						/>
					</div>
					<p>
						{filtered.length} titles · {panel.changes} of {config.perDay} assignments in the last 24 hours
						· {config.perRun} per run
					</p>
					{#if stale}<p>Save your changes and refresh before applying.</p>{/if}
					{#each visible as t}
						<article>
							<div class="flex flex-wrap items-center justify-between gap-3">
								<div class="flex items-center gap-2">
									<Toggle
										ariaLabel={'Select ' + t.title}
										disabled={stale || locked || !!t.blocked}
										checked={selected.includes(t.id)}
										on:change={(e) =>
											(selected = e.detail
												? [...selected, t.id]
												: selected.filter((id) => id !== t.id))}
									/><strong>{t.title}</strong>
									{t.facts.year ?? ''}
								</div>
								<span>
									{name(t.current, profiles)} → <strong>{name(t.target, profiles)}</strong>
								</span>
								<Button
									size="xs"
									text={t.locked ? 'Unlock' : 'Lock'}
									disabled={stale || locked}
									on:click={() =>
										call('lock', { item: t.id }, (t.locked ? 'Unlock ' : 'Lock ') + t.title + '?')}
								/>
							</div>
							<p>
								{#if t.visual}Visual {t.visual} · Audience {t.audience} · {t.relevance} · {t.hours !=
									null
										? t.hours < 10
											? Math.round(t.hours * 60) + ' min'
											: t.hours.toFixed(1) + ' h'
										: 'runtime unknown'} ·
								{/if}{t.tier ? t.tier + ' · ' : ''}{t.reason}
							</p>
							<p>
								<span title={typeof t.facts.sizeGB === 'number' ? gbTip(t.facts.sizeGB) : ''}>
									{typeof t.facts.sizeGB === 'number' ? gb(t.facts.sizeGB) : 'Size unknown'}
								</span>
								{#if t.sizeBand === 'above'}
									· Above maximum
								{:else if t.sizeBand === 'below'}
									· Below minimum
								{/if}
								{t.estimatedGB != null ? '· estimated ' + gb(t.estimatedGB) : ''} · Score {t.facts
									.score ?? 'unknown'}
							</p>
							{#if t.blocked || t.waiting || t.warnings.length}<p
									class="text-amber-700 dark:text-amber-400"
								>
									{[t.blocked, t.waiting, ...t.warnings].filter(Boolean).join(' · ')}
								</p>{/if}
							<div class="options">
								<Button
									size="xs"
									text={detail && (detail.row as Row)?.id === t.id
										? 'Hide explanation'
										: 'Why this profile'}
									disabled={busy}
									on:click={() =>
										detail && (detail.row as Row)?.id === t.id
											? (detail = undefined)
											: call('explain', { item: t.id, config })}
								/>
								<NativeChoice
									label="Visual Class override"
									hideLabel
									value={t.override ?? ''}
									on:change={(e) =>
										exception(
											'visual',
											t,
											(e.currentTarget as HTMLSelectElement).value,
											'Save this Visual Class override for ' + t.title + '?'
										)}
								>
									<option value="">Visual Class from metadata</option>{#each visuals as v}<option
											value={v}
										>
											Visual {v}
										</option>{/each}
								</NativeChoice>
								<NativeChoice
									label="Profile lock"
									hideLabel
									value={t.profileLock ?? 0}
									on:change={(e) =>
										exception(
											'profileLock',
											t,
											Number((e.currentTarget as HTMLSelectElement).value),
											'Save this profile lock for ' + t.title + '?'
										)}
								>
									<option value={0}>Rules decide</option>{#each profiles as p}<option value={p.id}>
											Lock to {p.name}
										</option>{/each}
								</NativeChoice>
								{#if t.blocked.startsWith('External profile change')}
									<Button
										size="xs"
										text={'Keep ' + name(t.current, profiles) + ' as lock'}
										on:click={() =>
											exception(
												'profileLock',
												t,
												t.current,
												'Respect the profile set in Arr and lock ' + t.title + ' to it?'
											)}
									/>
								{/if}
							</div>
							{#if detail && (detail.row as Row)?.id === t.id}
								<Button
									size="xs"
									text="Refresh this title from TMDB"
									disabled={busy || !config.tmdb}
									on:click={() => call('explain', { item: t.id, config, refresh: true })}
								/>
								<Explanation {detail} profileName={(id) => name(id, profiles)} />
							{/if}
							<details>
								<summary>Metadata and manual actions</summary>
								<div class="gridform">
									{#each Object.entries(t.facts) as [key, value]}
										<div class="min-w-0 break-words">
											<span class="text-xs text-neutral-500">
												{fieldSpec(key as Field).label} · {t.source[key] ?? t.source.default}
											</span>
											<div>
												{Array.isArray(value)
													? value.join(', ') || 'None'
													: typeof value === 'number'
														? Number(value.toFixed(3))
														: String(value)}
											</div>
										</div>
									{/each}
								</div>
								<div class="options">
									<NativeChoice hideLabel label="Manual profile" bind:value={overrides[t.id]}>
										<option value={undefined}>Select profile</option>{#each profiles as p}<option
												value={p.id}
											>
												{p.name}
											</option>{/each}
									</NativeChoice>
									<Button
										text="Assign manually"
										disabled={stale || locked || !config.enabled || t.locked || !overrides[t.id]}
										on:click={() => change([t], overrides[t.id])}
									/>
									{#if t.previous}<Button
											text={'Restore ' + name(t.previous, profiles)}
											disabled={stale || locked || !config.enabled || t.locked}
											on:click={() => change([t], t.previous!)}
										/>{/if}
								</div>
							</details>
						</article>
					{/each}
					<div class="options">
						<Button text="Previous" disabled={!page} on:click={() => page--} /><span>
							Page {page + 1}
						</span><Button
							text="Next"
							disabled={(page + 1) * 40 >= filtered.length}
							on:click={() => page++}
						/>
					</div>
				{:else}<p>Use Preview or Refresh from Arr to load titles and review their metadata.</p>{/if}
			</section>
		{:else if tab === 2}
			<section>
				<h2>Storage Overview</h2>
				<p>
					Read only. Sizes come from Arr; estimates come from the last saved Dynamic Profiles
					evaluation.
				</p>
				<div class="gridform">
					<div>
						<p>All scanned instances</p>
						<h2 title={exactBytes(total)}>{size(total)}</h2>
					</div>
					<div>
						<p>This instance</p>
						<h2 title={exactBytes(panel.storage?.bytes)}>{size(panel.storage?.bytes)}</h2>
					</div>
					{#if panel.estimate}
						{@const e = panel.estimate}
						<div>
							<p>Estimated with Dynamic Profiles · {e.estimatedTitles} titles</p>
							<h2 title={gbTip(e.estimatedGB)}>{gb(e.estimatedGB)}</h2>
						</div>
						<div>
							<p>Estimated difference</p>
							<h2 title={gbTip(e.differenceGB)}>{gb(e.differenceGB, true)}</h2>
						</div>
					{/if}
				</div>
				{#if panel.estimate}
					<p>
						{Object.entries(panel.estimate.profiles)
							.map(([k, n]) => `${k} ${n}`)
							.join(' · ')} · {panel.estimate.upgrades} upgrades · {panel.estimate.downgrades} downgrades
						· {date(panel.estimate.time)}
					</p>
				{:else}<p>Run Preview changes once to see estimated storage per tier.</p>{/if}
				{#each panel.instances as x}<p>
						{x.name} · {size(x.bytes)} · {x.time ? date(x.time) : 'Not scanned'}
					</p>{/each}
				{#if panel.storage}
					{@const st = panel.storage}
					<p>
						{st.unknown} unknown file sizes {st.episodes
							? ' · Average episode ' + size(st.bytes / st.episodes)
							: ''}
					</p>
					<div class="gridform">
						{#each st.breakdown as group}
							<div>
								<h3>{group.label}</h3>
								{#each group.rows as [k, n]}
									<div class="mt-3 flex justify-between gap-2">
										<span>{k}</span><span title={exactBytes(n)}>{size(n)}</span>
									</div>
									<div class="mt-1 h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-700">
										<div
											class="h-full rounded-full bg-accent-500"
											style:width={(100 * n) / st.bytes + '%'}
										></div>
									</div>
								{/each}
							</div>
						{/each}
					</div>
				{/if}
				<div class="options">
					<Button text="Refresh from Arr" on:click={() => review(true)} />
				</div>
			</section>
			{#if panel.storage}
				<section>
					<h2>Largest {data.instance.type === 'radarr' ? 'movies' : 'series'}</h2>
					{#each panel.storage.biggest as x}
						<article class="flex items-center justify-between gap-2">
							<span>{x.title}</span><span title={exactBytes(x.bytes)}>{size(x.bytes)}</span>
							<Button
								text="Review"
								size="xs"
								disabled={!rows.length}
								on:click={() => inspect(x.id)}
							/>
						</article>
					{/each}
				</section>
			{/if}
		{:else}
			<section>
				<div class="flex items-center justify-between">
					<h2>Activity</h2>
					<Button text="Refresh" on:click={() => call('status')} />
				</div>
				<p>Open actions and the latest 200 records.</p>
				{#each panel.events as e}
					<article>
						<div class="flex flex-wrap justify-between gap-2">
							<strong>{e.title} · {e.kind}</strong><span>{date(e.time)}</span>
						</div>
						<p>
							{e.status} · {e.detail}{e.previous && e.target
								? ' · ' + name(e.previous, profiles) + ' → ' + name(e.target, profiles)
								: ''}
						</p>
						{#if ['pending', 'uncertain', 'submitted'].includes(e.status)}
							<Button
								text="Acknowledge after checking Arr"
								disabled={locked}
								size="xs"
								on:click={() =>
									call(
										'dismiss',
										{ log: e.id },
										'Have you checked that no import or write remains pending in Arr? This releases the action slot.'
									)}
							/>
						{/if}
					</article>
				{:else}<p>No activity recorded.</p>{/each}
			</section>
		{/if}
	</fieldset>
</div>

<style>
	.chix :global(section) {
		background: var(--card, #fff);
		border: 1px solid #e5e5e5;
		border-radius: 1rem;
		padding: 1.25rem;
		margin-bottom: 1.25rem;
	}
	:global(.dark) .chix :global(section) {
		background: #171717;
		border-color: #404040;
	}
	.chix :global(h2) {
		font-size: 1.08rem;
		font-weight: 650;
	}
	.chix :global(h3),
	.chix :global(summary) {
		font-weight: 600;
	}
	.chix :global(summary) {
		cursor: pointer;
		padding: 0.4rem 0;
	}
	.chix :global(p) {
		color: #737373;
		line-height: 1.55;
		margin: 0.25rem 0;
		overflow-wrap: anywhere;
	}
	:global(.dark) .chix :global(p) {
		color: #a3a3a3;
	}
	.chix :global(.options) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.8rem;
		margin: 0.9rem 0;
	}
	.chix :global(.gridform) {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
		gap: 1rem;
		margin: 1rem 0;
	}
	.chix :global(label) {
		font-size: 0.84rem;
		font-weight: 500;
		min-width: 0;
	}
	.chix article {
		border-top: 1px solid #a3a3a355;
		padding: 0.9rem 0;
	}
	.chix fieldset {
		min-width: 0;
	}
</style>
