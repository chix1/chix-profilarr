<script lang="ts">
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import Button from '$ui/button/Button.svelte';
	import Num from './Num.svelte';
	import {
		genreClasses,
		keywordLevels,
		visuals,
		type Classification,
		type Kind,
		type KeywordLevel
	} from '$shared/chix/classification';
	export let classification: Classification;
	export let kind: Kind;
	const classLabel: Record<string, string> = {
		visual: 'Visual candidate',
		medium: 'Medium',
		low: 'Low candidate',
		strongLow: 'Strong low',
		neutral: 'Neutral'
	};
	const levelLabel: Record<string, string> = {
		high: 'High',
		medium: 'Medium',
		strongLow: 'Strong Low',
		weakLow: 'Weak Low'
	};
	let newId = 0,
		newName = '',
		search = '',
		level = '',
		page = 0,
		keyword = '',
		group = '';
	let drafts: Record<number, string> = {};
	// Keywords are shared by movies and series, so names resolve against both genre lists.
	$: byId = new Map(
		(['movie', 'tv'] as const).flatMap((k) =>
			Object.entries(classification.genres[k]).map(([id, g]) => [Number(id), g.name])
		)
	);
	$: byName = new Map([...byId].map(([id, n]) => [n.toLowerCase(), id]));
	$: rows = classification.keywords
		.map((k, i) => ({ k, i }))
		.filter(
			({ k }) =>
				(!level || k.level === level) &&
				(k.name + ' ' + k.group).toLowerCase().includes(search.toLowerCase())
		);
	$: shown = rows.slice(page * 25, page * 25 + 25);
	$: verified = classification.keywords.filter((k) => k.id && k.verified).length;
	const names = (ids: number[]) => ids.map((id) => byId.get(id) ?? '#' + id).join(', ');
	function setGenres(i: number, text: string) {
		classification.keywords[i].genres = [
			...new Set(
				text
					.split(',')
					.map((s) => byName.get(s.trim().toLowerCase()) ?? Number(s.trim().replace('#', '')))
					.filter((n) => Number.isSafeInteger(n) && n > 0)
			)
		];
		classification = classification;
	}
	function addGenre() {
		if (!Number.isSafeInteger(newId) || newId <= 0 || !newName.trim()) return;
		classification.genres[kind][String(newId)] = { name: newName.trim(), class: 'medium' };
		classification = classification;
		newId = 0;
		newName = '';
	}
	function addKeyword() {
		if (!keyword.trim()) return;
		classification.keywords = [
			{
				name: keyword.trim().toLowerCase(),
				group: group.trim() || 'Custom',
				level: 'medium',
				genres: []
			},
			...classification.keywords
		];
		keyword = '';
		page = 0;
	}
	$: overrides = Object.entries(classification.overrides);
</script>

<section>
	<h2>Genres</h2>
	<p>Genres are judged together. Order and duplicates never matter.</p>
	<div class="gridform">
		{#each Object.entries(classification.genres[kind]) as [id, g]}
			<div class="flex items-end gap-2">
				<div class="min-w-0 grow">
					<NativeChoice
						label={`${g.name} · ${id}`}
						bind:value={classification.genres[kind][id].class}
					>
						{#each genreClasses as c}<option value={c}>{classLabel[c]}</option>{/each}
					</NativeChoice>
				</div>
				<Button
					size="xs"
					variant="ghost"
					text="Remove"
					on:click={() => {
						delete classification.genres[kind][id];
						classification = classification;
					}}
				/>
			</div>
		{/each}
	</div>
	<div class="options">
		<Num label="TMDB genre ID" name="new-genre-id" bind:value={newId} />
		<FormInput label="Genre name" name="new-genre-name" bind:value={newName} />
		<Button text="Add genre" on:click={addGenre} disabled={!newId || !newName.trim()} />
	</div>
</section>
<section>
	<h2>Keywords</h2>
	<p>
		{verified} of {classification.keywords.length} verified. Only verified TMDB IDs are used. High needs
		one of its genres.
	</p>
	<div class="options">
		<FormInput
			label="Find keyword"
			hideLabel
			name="keyword-search"
			placeholder="Find keyword or group"
			bind:value={search}
			on:input={() => (page = 0)}
		/>
		<NativeChoice label="Level" hideLabel bind:value={level} on:change={() => (page = 0)}>
			<option value="">All levels</option>{#each keywordLevels as l}<option value={l}>
					{levelLabel[l]}
				</option>{/each}
		</NativeChoice>
	</div>
	{#each shown as { k, i } (k.name + i)}
		<div
			class="grid grid-cols-1 items-end gap-2 border-t border-neutral-200 py-2 md:grid-cols-[2fr_1fr_1fr_3fr_auto] dark:border-neutral-700"
		>
			<div class="min-w-0">
				<strong class="break-words">{k.name}</strong>
				<p class="text-xs">{k.id && k.verified ? 'TMDB ' + k.id : 'Unresolved · inactive'}</p>
			</div>
			<FormInput
				label="Group"
				hideLabel
				name={'kw-group-' + i}
				bind:value={classification.keywords[i].group}
			/>
			<NativeChoice label="Level" hideLabel bind:value={classification.keywords[i].level}>
				{#each keywordLevels as l}<option value={l as KeywordLevel}>{levelLabel[l]}</option>{/each}
			</NativeChoice>
			<FormInput
				label="Relevant genres"
				hideLabel
				name={'kw-genres-' + i}
				placeholder="Relevant genres"
				value={drafts[i] ?? names(k.genres)}
				on:input={(e) => (drafts[i] = e.detail)}
				on:blur={() => {
					if (drafts[i] != null) setGenres(i, drafts[i]);
					delete drafts[i];
					drafts = drafts;
				}}
			/>
			<Button
				size="xs"
				variant="ghost"
				text="Remove"
				on:click={() =>
					(classification.keywords = classification.keywords.filter((_, idx) => idx !== i))}
			/>
		</div>
	{/each}
	<div class="options">
		<Button text="Previous" size="xs" disabled={!page} on:click={() => page--} /><span>
			{rows.length} keywords · page {page + 1}
		</span><Button
			text="Next"
			size="xs"
			disabled={(page + 1) * 25 >= rows.length}
			on:click={() => page++}
		/>
	</div>
	<div class="options">
		<FormInput label="New keyword" name="new-keyword" bind:value={keyword} />
		<FormInput label="Group" name="new-keyword-group" placeholder="Custom" bind:value={group} />
		<Button text="Add keyword" on:click={addKeyword} disabled={!keyword.trim()} />
	</div>
</section>
<section>
	<h2>Visual Class overrides</h2>
	{#each overrides as [identity, value]}
		<div class="options">
			<span class="font-mono">{identity}</span>
			<NativeChoice label="Visual Class" hideLabel bind:value={classification.overrides[identity]}>
				{#each visuals as v}<option value={v}>{v}</option>{/each}
			</NativeChoice>
			<Button
				size="xs"
				variant="ghost"
				text="Remove"
				on:click={() => {
					delete classification.overrides[identity];
					classification = classification;
				}}
			/>
			<span class="sr-only">{value}</span>
		</div>
	{:else}<p>No overrides. Set one for a title from Preview.</p>{/each}
</section>
