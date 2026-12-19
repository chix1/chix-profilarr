<script lang="ts">
	import type { PageData } from './$types';
	import { baseline, validateAdaptive } from '$shared/chix/adaptive-config';
	import type { Config, ProfileKey, Visual } from '$shared/chix/adaptive';
	import type { adaptivePreview, adaptiveSummary } from '$lib/server/chix/adaptive';
	import PageMeta from '$ui/meta/PageMeta.svelte';
	export let data: PageData;
	let config: Config = structuredClone(data.adaptive.config),
		revision = data.adaptive.revision;
	let editor = JSON.stringify(config, null, 2),
		busy = false,
		notice = '',
		filter = '',
		profileFilter = '',
		page = 0;
	let rows: ReturnType<typeof adaptivePreview> = [],
		summary: ReturnType<typeof adaptiveSummary> | undefined;
	let profiles: { id: number; name: string }[] = [];
	let detail: ReturnType<typeof adaptivePreview>[number] | undefined;
	let progress = '';
	let copies = data.copies;
	const keys = Object.keys(config.profiles) as ProfileKey[];
	const relevant = keys.filter((k) =>
		k.startsWith(data.instance.type === 'radarr' ? 'movie_' : 'tv_')
	);
	$: filtered = rows.filter(
		(r) =>
			r.title.toLowerCase().includes(filter.toLowerCase()) &&
			(!profileFilter || r.target === profileFilter)
	);
	$: visible = filtered.slice(page * 50, page * 50 + 50);
	const gb = (n: number | undefined) =>
		n == null ? 'Unknown' : n.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' GB';
	function syncEditor() {
		editor = JSON.stringify(config, null, 2);
	}
	function readEditor() {
		try {
			const c = JSON.parse(editor);
			if (!validateAdaptive(c)) throw new Error();
			config = c;
			notice = 'Configuration loaded into editor. Preview or save to continue.';
		} catch {
			notice = 'Invalid configuration. No changes saved.';
		}
	}
	async function call(action: string, extra: Record<string, unknown> = {}) {
		if (busy) return;
		busy = true;
		notice = '';
		try {
			const response = await fetch(`/arr/${data.instance.id}/automation/control`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'X-Chix': '1' },
				body: JSON.stringify({
					action: 'adaptive-' + action,
					adaptive: config,
					adaptiveRevision: revision,
					confirmed: config.automatic,
					...extra
				})
			});
			const body = await response.json();
			if (!response.ok) throw new Error(body.error ?? 'Request failed');
			if (body.saved) {
				config = body.saved.config;
				revision = body.saved.revision;
				syncEditor();
				rows = [];
				summary = undefined;
			}
			if (body.copies) copies = body.copies;
			if (body.rows) {
				rows = body.rows;
				summary = body.summary;
				profiles = body.profiles;
				page = 0;
			}
			if (body.progress)
				progress = `${body.progress.refreshed ?? 0} titles refreshed in this batch · ${body.progress.pending ?? 0} pending of ${body.progress.total ?? 0}`;
			notice =
				body.notice ??
				(action === 'preview'
					? 'Preview complete. No changes written to Radarr or Sonarr.'
					: 'Configuration updated.');
		} catch (e) {
			notice = e instanceof Error ? e.message : 'Request failed';
		} finally {
			busy = false;
		}
	}
	function download() {
		const url = URL.createObjectURL(
			new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
		);
		const a = document.createElement('a');
		a.href = url;
		a.download = 'chix-adaptive-v1.json';
		a.click();
		URL.revokeObjectURL(url);
	}
	async function upload(event: Event) {
		const f = (event.target as HTMLInputElement).files?.[0];
		if (!f) return;
		if (f.size > 800000) {
			notice = 'Configuration is too large';
			return;
		}
		editor = await f.text();
		readEditor();
		config.automatic = false;
		config.enabled = false;
		syncEditor();
	}
	function useBaseline() {
		config = {
			...baseline(),
			mappings: config.mappings,
			overrides: config.overrides,
			locks: config.locks,
			enabled: true
		};
		syncEditor();
		notice =
			'Baseline selected. Save to enable local evaluations. Automatic application remains off.';
	}
</script>

<PageMeta title="Adaptive Quality" />
<div class="adaptive">
	<a href={`/arr/${data.instance.id}/automation`}>← Automation</a>
	<h1>Chix – Adaptive Quality v1</h1>
	<p>
		Classify locally, map existing Quality Profiles, and preview before applying. Storage budgets
		are estimates, not download limits. No media searches, downloads or deletions are performed
		here.
	</p>
	<div class="actions">
		<button disabled={busy} on:click={useBaseline}>Use baseline</button>
		<button disabled={busy} on:click={() => call('duplicate')}>Duplicate baseline</button>
		<button disabled={busy} on:click={() => call('reset')}>Reset to baseline</button>
		<button on:click={download}>Export configuration</button>
		<select
			aria-label="Load saved baseline copy"
			on:change={(e) => {
				const index = Number(e.currentTarget.value);
				if (index >= 0 && copies[index]) {
					config = { ...structuredClone(copies[index].config), automatic: false };
					syncEditor();
					notice = 'Saved copy loaded for editing. Preview and save to activate.';
				}
			}}
			><option value={-1}>Load saved baseline copy</option>{#each copies as copy, index}<option
					value={index}>{copy.config.name} · revision {copy.revision}</option
				>{/each}</select
		>
		<label
			>Import configuration <input
				type="file"
				accept="application/json,.json"
				on:change={upload}
			/></label
		>
	</div>
	<label
		><input type="checkbox" bind:checked={config.enabled} on:change={syncEditor} /> Enable baseline evaluations</label
	>
	<label
		><input type="checkbox" bind:checked={config.automatic} on:change={syncEditor} /> Allow automatic
		profile application after confirmation periods (also requires instance automation enabled)</label
	>
	<p>
		Existing library titles wait for confirmation. Profile definitions and Custom Format scores are
		never modified.
	</p>
	<h2>Quality Profile mappings and storage budgets</h2>
	<p>Run a preview to load the existing profiles. Mappings use IDs and survive profile renames.</p>
	<div class="table">
		<table>
			<thead
				><tr
					><th>Logical profile</th><th>Existing profile</th><th>Min GB/h</th><th>Target GB/h</th><th
						>Max GB/h</th
					></tr
				></thead
			><tbody>
				{#each relevant as key}<tr
						><td>{config.profiles[key].name}</td><td
							><select
								aria-label={`Mapping for ${key}`}
								value={config.mappings[key] ?? 0}
								on:change={(e) => {
									const n = Number(e.currentTarget.value);
									if (n) config.mappings[key] = n;
									else delete config.mappings[key];
									syncEditor();
								}}
								><option value={0}>Unmapped</option
								>{#if config.mappings[key] && !profiles.some((p) => p.id === config.mappings[key])}<option
										value={config.mappings[key]}>#{config.mappings[key]} (not loaded)</option
									>{/if}{#each profiles as p}<option value={p.id}>{p.name} (#{p.id})</option
									>{/each}</select
							></td
						>{#each ['min', 'target', 'max'] as field}<td
								><input
									aria-label={`${key} ${field} GB per hour`}
									type="number"
									min="0.1"
									step="0.1"
									bind:value={config.profiles[key][field as 'min' | 'target' | 'max']}
									on:change={syncEditor}
								/></td
							>{/each}</tr
					>{/each}
			</tbody>
		</table>
	</div>
	<details>
		<summary>Edit rules and all baseline settings</summary>
		<p>
			Edit the versioned JSON configuration. This includes genre mappings, keyword groups,
			thresholds, regional adjustments, relevance windows, budgets, rule order, awards, overrides,
			locks and confirmation periods. Unresolved keywords have no ID and remain inactive. Importing
			always disables automation.
		</p>
		<textarea aria-label="Baseline configuration" rows="24" bind:value={editor}></textarea><button
			on:click={readEditor}>Load edited configuration</button
		>
	</details>
	<p>
		Verified keywords: {config.keywords.filter((k) => k.id && k.verified).length} / {config.keywords
			.length}. Verification requires your configured TMDb credential.
	</p>
	<div class="actions">
		<button disabled={busy} on:click={() => call('catalog')}
			>Verify next keyword batch and genre IDs</button
		><button disabled={busy} on:click={() => call('save')}>Save settings</button><button
			disabled={busy}
			on:click={() => call('preview')}>Preview changes</button
		><button disabled={busy} on:click={() => call('preview', { fresh: true, force: true })}
			>Refresh and re-evaluate next batch</button
		>
	</div>
	<p aria-live="polite">{busy ? 'Evaluating… ' + progress : notice}</p>
	{#if summary}<h2>Simulation</h2>
		<p>
			{summary.total} titles · {summary.unchanged} unchanged · {summary.locked} locked · {summary.unmapped}
			unmapped · {summary.pending} pending confirmation · {summary.insufficient} with insufficient metadata
			· {summary.upgrades} recommended upgrades · {summary.downgrades} recommended downgrades · {summary.unclassified}
			without a mapped current tier
		</p>
		<p>
			Actual current storage: {gb(summary.currentGB)}. Estimated target: {gb(summary.estimatedGB)} for
			{summary.estimatedTitles} comparable titles. Estimated difference: {gb(summary.differenceGB)}.
			Positive means potentially smaller. This is not a forecast of available releases or physical
			disk space.
		</p>
		<p>
			{Object.entries(summary.profiles)
				.map(([k, n]) => `${config.profiles[k as ProfileKey].name}: ${n}`)
				.join(' · ')}
		</p>{/if}
	<div class="actions">
		<input
			aria-label="Filter titles"
			placeholder="Filter titles"
			bind:value={filter}
			on:input={() => (page = 0)}
		/><select
			aria-label="Filter recommended profile"
			bind:value={profileFilter}
			on:change={() => (page = 0)}
			><option value="">All profiles</option>{#each relevant as k}<option value={k}
					>{config.profiles[k].name}</option
				>{/each}</select
		>
	</div>
	<div class="table">
		<table>
			<thead
				><tr
					><th>Title</th><th>Visual</th><th>Audience</th><th>Relevance</th><th>Runtime</th><th
						>Current</th
					><th>Recommended</th><th>Rule / status</th></tr
				></thead
			><tbody
				>{#each visible as r}<tr
						><td><button on:click={() => (detail = r)}>{r.title}</button></td><td>{r.visual}</td><td
							>{r.audience}</td
						><td>{r.relevance}</td><td>{r.hours?.toFixed(1) ?? '?'} h</td><td
							>{profiles.find((p) => p.id === r.current)?.name ?? r.current}</td
						><td>{config.profiles[r.target].name}</td><td
							>{r.rule} · {r.blocked || 'Ready'}{r.blocked === 'Pending confirmation'
								? ` (${r.remainingDays.toFixed(1)} days)`
								: ''}</td
						></tr
					>{/each}</tbody
			>
		</table>
	</div>
	<button disabled={page === 0} on:click={() => page--}>Previous</button><span>
		{page + 1}
	</span><button disabled={(page + 1) * 50 >= filtered.length} on:click={() => page++}>Next</button>
	{#if detail}<section>
			<h2>{detail.title}</h2>
			<p>{detail.reasons.join(' · ')}</p>
			<p>Actual: {gb(detail.currentGB)}. Estimated target: {gb(detail.estimatedGB)}.</p>
			<label
				>Visual override <select
					value={config.overrides[detail.external] ?? ''}
					on:change={(e) => {
						if (!detail) return;
						const value = e.currentTarget.value;
						if (value) config.overrides[detail.external] = value as Visual;
						else delete config.overrides[detail.external];
						syncEditor();
					}}
					><option value="">Automatic</option
					>{#each ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'] as v}<option>{v}</option>{/each}</select
				></label
			><label
				>Profile lock <select
					value={config.locks[detail.external] ?? ''}
					on:change={(e) => {
						if (!detail) return;
						const value = e.currentTarget.value;
						if (value) config.locks[detail.external] = value as ProfileKey;
						else delete config.locks[detail.external];
						syncEditor();
					}}
					><option value="">Unlocked</option
					>{#each relevant.filter((k) => config.mappings[k]) as k}<option value={k}
							>{config.profiles[k].name}</option
						>{/each}</select
				></label
			><button disabled={busy} on:click={() => call('preview', { item: detail?.id, force: true })}
				>Re-evaluate this title</button
			>
			<button
				disabled={busy || !config.locks[detail.external]}
				on:click={() => {
					if (confirm('Apply the saved locked profile to this title?'))
						void call('apply-lock', { item: detail?.id, confirmed: true });
				}}>Apply saved profile lock</button
			>
			<details>
				<summary>Decision trace and metadata sources</summary>
				<pre>{JSON.stringify({ trace: detail.trace, metadata: detail.metadata }, null, 2)}</pre>
			</details>
			<button on:click={() => (detail = undefined)}>Close details</button>
		</section>{/if}
</div>

<style>
	.adaptive {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		min-width: 0;
		gap: 1rem;
		padding: 1.5rem;
		max-width: 100%;
	}
	.adaptive > :global(*) {
		min-width: 0;
	}
	.actions > :global(*) {
		max-width: 100%;
	}
	input[type='file'] {
		max-width: 100%;
	}
	h1 {
		font-size: 1.6rem;
	}
	h2 {
		font-size: 1.2rem;
	}
	p {
		opacity: 0.85;
	}
	label {
		display: block;
	}
	.actions {
		display: flex;
		gap: 0.7rem;
		flex-wrap: wrap;
	}
	button,
	select,
	input,
	textarea {
		border: 1px solid #7776;
		border-radius: 0.35rem;
		padding: 0.45rem;
		background: transparent;
		color: inherit;
	}
	button {
		cursor: pointer;
	}
	button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		text-align: left;
	}
	th,
	td {
		padding: 0.5rem;
		border-bottom: 1px solid #7774;
	}
	td input {
		width: 6rem;
	}
	textarea {
		width: 100%;
		font-family: monospace;
	}
	.table {
		min-width: 0;
		max-width: 100%;
		overflow: auto;
	}
	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	section {
		border: 1px solid #7776;
		padding: 1rem;
	}
	summary {
		cursor: pointer;
	}
</style>
