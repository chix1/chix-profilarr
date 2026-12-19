<script lang="ts">
	import Button from '$ui/button/Button.svelte';
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import { formatDateTime } from '$shared/utils/dates';
	import {
		exportConfiguration,
		importConfiguration,
		resetToBaseline,
		usesBaseline
	} from '$shared/chix/baseline';
	import { tierKeys, type Kind } from '$shared/chix/classification';
	import type { Settings } from '$shared/chix/settings';
	export let config: Settings;
	export let kind: Kind;
	export let copies: { name: string; time: number }[];
	export let dirty: boolean;
	export let busy: boolean;
	export let timezone: string;
	export let tmdb: boolean;
	export let progress: { time: number; total: number; pending: number } | null;
	export let call: (action: string, extra?: Record<string, unknown>, prompt?: string) => unknown;
	export let review: () => unknown;
	let copy = 0,
		file: HTMLInputElement,
		problem = '';
	$: c = config.classification;
	$: inUse = usesBaseline(config.rules);
	$: unmapped = tierKeys.filter(
		(k) => k.startsWith(kind === 'movie' ? 'movie_' : 'tv_') && !c.tiers[k].profile
	).length;
	$: verified = c.keywords.filter((k) => k.id && k.verified).length;
	function use(prompt: string) {
		if (!confirm(prompt)) return;
		const next = resetToBaseline(kind, config.classification);
		config = { ...config, rules: next.rules, classification: next.classification };
	}
	function download() {
		const data = exportConfiguration(kind, config.rules, config.classification);
		const url = URL.createObjectURL(
			new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
		);
		const a = document.createElement('a');
		a.href = url;
		a.download = `chix-dynamic-profiles-${kind}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}
	async function upload() {
		problem = '';
		const f = file.files?.[0];
		if (!f) return;
		try {
			const next = importConfiguration(JSON.parse(await f.text()), kind, config.classification);
			config = { ...config, rules: next.rules, classification: next.classification };
		} catch (e) {
			problem = e instanceof Error ? e.message : 'Import failed';
		} finally {
			file.value = '';
		}
	}
</script>

<section>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h2>{c.name}</h2>
			<p>
				{inUse ? 'Baseline rules in use' : 'Own rules'} · {unmapped
					? unmapped + ' tiers unmapped'
					: 'All tiers mapped'} · {verified} of {c.keywords.length} keywords verified · {tmdb
					? progress
						? progress.pending
							? `TMDB ${progress.total - progress.pending} of ${progress.total} titles loaded`
							: 'TMDB metadata complete'
						: 'TMDB pending'
					: 'TMDB off'}
			</p>
		</div>
		<div class="flex flex-wrap gap-2">
			<Button
				text="Use baseline"
				variant={inUse ? 'secondary' : 'primary'}
				disabled={busy || inUse}
				on:click={() =>
					use('Replace the current rules with the baseline? Save a copy first to keep them.')}
			/>
			<Button
				text="Duplicate"
				disabled={busy || dirty}
				tooltip={dirty ? 'Save first' : ''}
				on:click={() => {
					const name = prompt('Name for this copy', c.name + ' copy');
					if (name) call('snapshot', { name });
				}}
			/>
			<Button
				text="Reset to baseline"
				disabled={busy}
				on:click={() =>
					use('Restore the shipped rules and values? Tier mappings, overrides and locks are kept.')}
			/>
			<Button text="Export" disabled={busy} on:click={download} />
			<Button text="Import" disabled={busy} on:click={() => file.click()} />
			<!-- lint-disable-next-line no-raw-ui -- hidden file picker for configuration import -->
			<input
				bind:this={file}
				type="file"
				accept="application/json"
				class="hidden"
				on:change={upload}
			/>
			<Button text="Preview changes" variant="primary" disabled={busy} on:click={review} />
		</div>
	</div>
	{#if problem}<p class="text-red-600 dark:text-red-300">{problem}</p>{/if}
	<div class="options">
		<Button
			text="Verify TMDB keywords and genres"
			size="xs"
			disabled={busy || dirty}
			tooltip={dirty ? 'Save first' : ''}
			on:click={() => call('catalog')}
		/>
		{#if copies.length}
			<NativeChoice label="Saved copies" hideLabel bind:value={copy}>
				{#each copies as x, i}<option value={i}>
						{x.name} · {formatDateTime(new Date(x.time).toISOString(), timezone)}
					</option>{/each}
			</NativeChoice>
			<Button
				text="Load copy"
				size="xs"
				disabled={busy}
				on:click={() => call('copy', { index: copy })}
			/>
		{/if}
	</div>
</section>
