<script lang="ts">
	import Button from '$ui/button/Button.svelte';
	import RuleGroup from './RuleGroup.svelte';
	import {
		blankGroup,
		types,
		fieldSpec,
		kind,
		type Group,
		type Field,
		type Condition
	} from '$shared/chix/rules';
	export let group: Group;
	export let depth = 0;
	function change(i: number, f: Field) {
		group.children[i] = {
			field: f,
			op: fieldSpec(f).operators[0].id,
			value: kind(f) === 'boolean' ? 'true' : '',
			unit: 'days'
		};
	}
	function value(i: number, k: 'value' | 'to', v: string) {
		(group.children[i] as Condition)[k] = v;
		group = { ...group };
	}
</script>

<div
	class="mt-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-900"
>
	<div class="flex flex-wrap items-center gap-2">
		<select aria-label="Logical operator" bind:value={group.join}>
			<option value="AND">AND · all</option><option value="OR">OR · any</option><option value="NOT"
				>NOT · invert all</option
			>
		</select>
		<Button
			text="+ Condition"
			size="xs"
			on:click={() => (group.children = [...group.children, blankGroup().children[0]])}
		/>
		<Button
			text="+ Group"
			size="xs"
			disabled={depth >= 8}
			on:click={() => (group.children = [...group.children, blankGroup()])}
		/>
	</div>
	{#each group.children as child, i}
		<div class="mt-2 flex flex-wrap items-center gap-2">
			{#if 'join' in child}
				<div class="min-w-0 grow"><RuleGroup bind:group={child} depth={depth + 1} /></div>
			{:else}
				<select
					aria-label="Metadata"
					value={child.field}
					on:change={(e) => change(i, e.currentTarget.value as Field)}
				>
					{#each Object.entries(types) as [label, fields]}
						<optgroup {label}
							>{#each fields as f}<option value={f}>{fieldSpec(f).label}</option>{/each}</optgroup
						>
					{/each}
				</select>
				<select aria-label="Comparison" bind:value={child.op}>
					{#each fieldSpec(child.field).operators as op}<option value={op.id}>{op.label}</option
						>{/each}
				</select>
				{#if !child.op.startsWith('is ')}
					{#if kind(child.field) === 'boolean'}
						<select aria-label="Value" bind:value={child.value}
							><option value="true">True</option><option value="false">False</option></select
						>
					{:else}
						{@const type =
							child.op === 'within last' || kind(child.field) === 'number'
								? 'number'
								: kind(child.field) === 'date'
									? 'date'
									: 'text'}
						<input
							aria-label="Value"
							class="min-w-24 grow"
							{type}
							step="any"
							value={child.value}
							placeholder={kind(child.field) === 'list' ? 'Comedy, Drama' : 'Value'}
							on:input={(e) => value(i, 'value', e.currentTarget.value)}
						/>
						{#if child.op === 'between'}
							<input
								aria-label="Upper bound"
								class="min-w-24 grow"
								{type}
								step="any"
								value={child.to ?? ''}
								placeholder="Upper bound"
								on:input={(e) => value(i, 'to', e.currentTarget.value)}
							/>
						{:else if child.op === 'within last'}
							<select aria-label="Period" bind:value={child.unit}
								><option value="days">Days</option><option value="months">Months</option><option
									value="years">Years</option
								></select
							>
						{/if}
					{/if}
				{/if}
			{/if}
			<Button
				text="Remove"
				variant="ghost"
				size="xs"
				disabled={group.children.length === 1}
				on:click={() => (group.children = group.children.filter((_, idx) => idx !== i))}
			/>
		</div>
	{/each}
</div>
