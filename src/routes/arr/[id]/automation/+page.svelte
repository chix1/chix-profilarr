<script lang="ts">
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import type { preview } from '$lib/server/chix/profiles';
	import type { Offer } from '$lib/server/chix/replacement';
	import { fieldSpec, type Field } from '$shared/chix/rules';
	import { formatDateTime } from '$shared/utils/dates';
	import Button from '$ui/button/Button.svelte';
	import StickyCard from '$ui/card/StickyCard.svelte';
	import PageMeta from '$ui/meta/PageMeta.svelte';
	import Save from '@lucide/svelte/icons/save';
	import Eye from '@lucide/svelte/icons/eye';
	import Rules from './Rules.svelte';
	import Policies from './Policies.svelte';
	export let data: PageData;
	type Row = ReturnType<typeof preview>[number];
	let panel = data.panel,
		config = structuredClone(panel.config);
	let keys = { bazarr: '', tmdb: '', tautulli: '' };
	let profiles: { id: number; name: string }[] = [];
	const tabs = [
		'Dynamic Profiles',
		'Preview',
		'Subtitle Protection',
		'Storage Overview',
		'Activity'
	];
	let tab = 0,
		busy = false,
		notice = '',
		failed = false;
	let rows: Row[] = [],
		selected: number[] = [],
		term = '',
		offset = 0,
		filter = '',
		page = 0,
		changesOnly = false;
	let overrides: Record<number, number> = {},
		seasons: Record<number, number> = {};
	let offers: Offer[] = [],
		reasons: [string, number][] = [],
		candidate = 0,
		season: number | undefined,
		blocked = '',
		previewed = '',
		time = 0;
	const date = (n: number) => formatDateTime(new Date(n).toISOString(), data.timezone ?? 'UTC');
	const size = (n?: number | null) =>
		n == null
			? 'Unknown'
			: n === 0
				? '0 B'
				: Math.abs(n) < 1e6
					? (n / 1000).toFixed(1) + ' KB'
					: Math.abs(n) < 1e9
						? (n / 1e6).toFixed(1) + ' MB'
						: (n / 1e9).toFixed(2) + ' GB';
	const name = (id: number, ps = profiles) => ps.find((p) => p.id === id)?.name ?? '#' + id;
	$: dirty =
		JSON.stringify(config) !== JSON.stringify(panel.config) || Object.values(keys).some(Boolean);
	$: stale = dirty || previewed !== JSON.stringify(config);
	$: filtered = rows.filter(
		(t) =>
			(!changesOnly || t.current !== t.target) &&
			t.title.toLowerCase().includes(filter.toLowerCase())
	);
	$: visible = filtered.slice(page * 40, page * 40 + 40);
	$: locked = busy || panel.paused;
	$: estimated = offers[0]?.saving;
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
					term,
					offset,
					...extra
				})
			});
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? 'Action failed');
			if (body.panel.revision !== panel.revision && action !== 'save' && action !== 'lock')
				throw new Error('Settings changed elsewhere. Reload before continuing.');
			panel = body.panel;
			notice = body.notice;
			if (body.profiles) profiles = body.profiles;
			if (action === 'save' || action === 'lock') {
				config = structuredClone(panel.config);
				keys = { bazarr: '', tmdb: '', tautulli: '' };
			}
			if (['save', 'lock', 'apply', 'override', 'replace'].includes(action)) {
				selected = [];
				rows = [];
				previewed = '';
				candidate = 0;
				offers = [];
				time = 0;
			}
			if (action === 'preview') {
				rows = body.rows;
				time = body.time;
				page = 0;
				previewed = JSON.stringify(config);
				selected = [];
				candidate = 0;
				offers = [];
				tab = 1;
			}
			if (action === 'search') {
				candidate = Number(extra.item);
				season = extra.season as number | undefined;
				offers = body.offers;
				reasons = body.reasons;
				blocked = body.blocked;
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
	function browse(delta: number) {
		offset = Math.max(0, offset + delta);
		void call('status');
	}
	function inspect(id: number) {
		const row = rows.find((r) => r.id === id);
		if (!row) return;
		filter = row.title;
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
						? 'Instance actions enabled'
						: 'Profile and replacement actions off'} · {panel.config.protect
					? 'Protection enabled'
					: 'Protection off'}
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
			<button
				class="cursor-pointer border-b-2 px-3 py-3 font-medium {i === tab
					? 'border-accent-500 text-accent-600 dark:text-accent-400'
					: 'border-transparent text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-200'}"
				aria-pressed={i === tab}
				on:click={() => (tab = i)}>{text}</button
			>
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
			<Rules
				bind:config
				bind:keys
				{profiles}
				hasTMDB={panel.hasTMDB}
				hasTautulli={panel.hasTautulli}
			/>
		{:else if tab === 1}
			<section>
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div>
						<h2>Assignment preview</h2>
						<p>
							{time ? date(time) + ' · ' : ''}Preview reads the library. It makes no profile,
							download, tag or subtitle changes.
						</p>
					</div>
					<Button text="Refresh from Arr" on:click={() => review(true)} />
				</div>
				{#if time}
					<div class="options">
						<input
							aria-label="Filter titles"
							placeholder="Find a title"
							bind:value={filter}
							on:input={() => (page = 0)}
						/>
						<label
							><input type="checkbox" bind:checked={changesOnly} on:change={() => (page = 0)} /> Proposed
							changes only</label
						>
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
								<label
									><input
										type="checkbox"
										disabled={stale || locked || !!t.blocked}
										value={t.id}
										bind:group={selected}
									/> <strong>{t.title}</strong>
									{t.facts.year ?? ''}</label
								>
								<span
									>{name(t.current, profiles)} → <strong>{name(t.target, profiles)}</strong></span
								>
								<Button
									size="xs"
									text={t.locked ? 'Unlock' : 'Lock'}
									disabled={stale || locked}
									on:click={() =>
										call('lock', { item: t.id }, (t.locked ? 'Unlock ' : 'Lock ') + t.title + '?')}
								/>
							</div>
							<p>
								{t.reason} · {typeof t.facts.sizeGB === 'number'
									? size(t.facts.sizeGB * 1e9)
									: 'Size unknown'} · Score {t.facts.score ?? 'unknown'} · Subtitles {t.subtitle}
							</p>
							{#if t.blocked || t.warnings.length}<p class="text-amber-700 dark:text-amber-400">
									{[t.blocked, ...t.warnings].filter(Boolean).join(' · ')}
								</p>{/if}
							<details>
								<summary>Metadata and manual actions</summary>
								<div class="gridform">
									{#each Object.entries(t.facts) as [key, value]}
										<div class="min-w-0 break-words">
											<span class="text-xs text-neutral-500"
												>{fieldSpec(key as Field).label} · {t.source[key] ?? t.source.default}</span
											>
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
									<select aria-label="Manual profile" bind:value={overrides[t.id]}
										><option value={undefined}>Select profile</option>{#each profiles as p}<option
												value={p.id}>{p.name}</option
											>{/each}</select
									>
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
									{#if t.seasons.length}
										<select aria-label="Search season" bind:value={seasons[t.id]}
											><option value={undefined}>Choose season</option>{#each t.seasons as n}<option
													value={n}>Season {n}</option
												>{/each}</select
										>
									{/if}
									<Button
										text="Inspect releases"
										disabled={locked ||
											stale ||
											!t.facts.hasFile ||
											t.locked ||
											(data.instance.type === 'sonarr' && seasons[t.id] == null)}
										on:click={() => call('search', { item: t.id, season: seasons[t.id] })}
									/>
								</div>
							</details>
							{#if candidate === t.id}
								<div class="mt-3 rounded-xl bg-accent-500/10 p-4">
									<h3>Interactive search {season != null ? '· Season ' + season : ''}</h3>
									<p>
										{offers.length} eligible · {panel.searches} of {config.searches} searches used · {blocked ||
											'Rechecked before submission'}
									</p>
									{#each offers as o}
										<article>
											<strong class="break-words">{o.title}</strong>
											<p>
												Score {o.score} · {size(o.before)} → {size(o.size)} · Estimated saving {size(
													o.saving
												)}
												{o.episodeCount > 1
													? ' · ' + o.episodeCount + ' episodes at ' + size(o.perEpisode) + ' each'
													: ''}
											</p>
											<Button
												size="xs"
												text="Approve replacement"
												disabled={stale ||
													locked ||
													!!blocked ||
													!config.replace ||
													!config.enabled}
												on:click={() =>
													call(
														'replace',
														{ item: t.id, season, token: o.token },
														'Ask Arr to grab this exact release? Video replacement cannot be undone by Chix. ' +
															(config.protect
																? 'A verified backup is required.'
																: 'Subtitle protection is OFF.')
													)}
											/>
										</article>
									{/each}
									{#each reasons as [reason, n]}<p>{n} × {reason}</p>{/each}
								</div>
							{/if}
						</article>
					{/each}
					<div class="options">
						<Button text="Previous" disabled={!page} on:click={() => page--} /><span
							>Page {page + 1}</span
						><Button
							text="Next"
							disabled={(page + 1) * 40 >= filtered.length}
							on:click={() => page++}
						/>
					</div>
				{:else}<p>Use Preview or Refresh from Arr to load titles and review their metadata.</p>{/if}
			</section>
		{:else if tab === 2}
			<section>
				<div class="gridform">
					<div>
						<p>Unique subtitle objects</p>
						<h2>{panel.health.files}</h2>
					</div>
					<div>
						<p>Versions</p>
						<h2>{panel.health.versions}</h2>
					</div>
					<div>
						<p>Backup data</p>
						<h2>{size(panel.health.bytes)}</h2>
					</div>
					<div>
						<p>Watcher</p>
						<strong>{panel.watch}</strong>
					</div>
				</div>
				<p>
					{panel.scan
						? `${date(panel.scan.time)} · ${panel.scan.files} files checked · ${panel.scan.failures} failures`
						: 'No completed scan. Run a full backup before enabling replacements.'}
				</p>
				<div class="options">
					<Button
						text="Back up library"
						variant="primary"
						disabled={dirty || locked}
						on:click={() =>
							call(
								'backup',
								{},
								'Scan the full library and verify subtitle objects on the backup mount?'
							)}
					/>
					<Button
						text="Test Bazarr"
						disabled={dirty || !panel.hasBazarr}
						on:click={() => call('bazarr')}
					/>
					<Button text="Refresh status" on:click={() => call('status')} />
					<Button
						text="Apply retention"
						disabled={dirty || locked || !config.keep}
						on:click={() =>
							call(
								'prune',
								{},
								'Permanently remove eligible older backup versions according to saved retention settings?'
							)}
					/>
				</div>
				{#each panel.warnings as w}<p>{w.identity} · {w.status}</p>{/each}
			</section>
			<Policies bind:config bind:keys subtitles={true} hasBazarr={panel.hasBazarr} />
			<section>
				<h2>Backup catalog</h2>
				<div class="options">
					<input
						aria-label="Find subtitle"
						placeholder="Filename or media ID"
						bind:value={term}
					/><Button
						text="Find"
						on:click={() => {
							offset = 0;
							browse(0);
						}}
					/>
				</div>
				{#each panel.catalog.slice(0, 50) as v}
					<article>
						<strong class="break-all">{v.name}</strong>
						<p>
							{v.identity} · File {v.file} · {date(v.time)} · {size(v.bytes)} · {v.origin} · Sync {v.sync}
						</p>
						<div class="options">
							<Button
								text="Restore"
								disabled={dirty || locked}
								size="xs"
								on:click={() =>
									call(
										'restore',
										{ version: v.id },
										'Restore this version alongside the current media? Existing external tracks will be preserved.'
									)}
							/>
							<Button
								text={v.origin === 'manual' ? 'Corrected' : 'Mark corrected'}
								size="xs"
								disabled={locked || v.origin === 'manual'}
								on:click={() =>
									call(
										'pin',
										{ version: v.id },
										'Mark as manually corrected and keep this version?'
									)}
							/>
							<code class="text-xs break-all" title={v.digest}
								>SHA-256 {v.digest.slice(0, 12)}…</code
							>
						</div>
					</article>
				{:else}<p>No matching backups.</p>{/each}
				<div class="options">
					<Button text="Previous" disabled={!offset} on:click={() => browse(-50)} /><Button
						text="Next"
						disabled={panel.catalog.length <= 50}
						on:click={() => browse(50)}
					/>
				</div>
			</section>
		{:else if tab === 3}
			<section>
				<h2>Storage Overview</h2>
				<div class="gridform">
					<div>
						<p>All scanned instances</p>
						<h2>{size(total)}</h2>
					</div>
					<div>
						<p>This instance</p>
						<h2>{size(panel.storage?.bytes)}</h2>
					</div>
					<div>
						<p>Confirmed savings</p>
						<h2>{size(panel.saved)}</h2>
					</div>
					<div>
						<p>Top candidate in last search</p>
						<h2>{estimated ? size(estimated) + ' estimated' : 'No estimate'}</h2>
					</div>
				</div>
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
										<span>{k}</span><span>{size(n)}</span>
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
					<Button text="Refresh and inspect titles" on:click={() => review(true)} />
				</div>
			</section>
			<Policies bind:config bind:keys subtitles={false} hasBazarr={panel.hasBazarr} />
			{#if panel.storage}
				<section>
					<h2>Largest {data.instance.type === 'radarr' ? 'movies' : 'series'}</h2>
					{#each panel.storage.biggest as x}
						<article class="flex items-center justify-between gap-2">
							<span>{x.title}</span><span>{size(x.bytes)}</span>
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
				<p>
					Open actions and the latest 200 records. Restoring a profile does not restore a replaced
					video.
				</p>
				{#each panel.events as e}
					<article>
						<div class="flex flex-wrap justify-between gap-2">
							<strong>{e.title} · {e.kind}</strong><span>{date(e.time)}</span>
						</div>
						<p>
							{e.status} · {e.detail}{e.previous && e.target
								? ' · ' + name(e.previous, profiles) + ' → ' + name(e.target, profiles)
								: ''}{e.saved != null ? ' · ' + size(e.saved) : ''}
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
	.chix :global(input:not([type='checkbox'])),
	.chix :global(select) {
		min-width: 0;
		max-width: 100%;
		border: 1px solid #a3a3a370;
		border-radius: 0.6rem;
		padding: 0.5rem 0.65rem;
		background: transparent;
		color: inherit;
		font-weight: 400;
	}
	.chix :global(label input:not([type='checkbox'])),
	.chix :global(label select) {
		display: block;
		width: 100%;
		margin-top: 0.34rem;
	}
	.chix :global(input[type='checkbox']) {
		accent-color: var(--accent-500);
		vertical-align: middle;
		margin-right: 0.32rem;
	}
	:global(.dark) .chix :global(select) {
		color-scheme: dark;
	}
	.chix article {
		border-top: 1px solid #a3a3a355;
		padding: 0.9rem 0;
	}
	.chix fieldset {
		min-width: 0;
	}
</style>
