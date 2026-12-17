<script lang="ts">
	// Native option groups keep large metadata menus searchable by keyboard.
	// Binding preserves numeric Arr IDs, including zero and an unset season.
	export let label: string;
	export let hideLabel = false;
	export let value: string | number | undefined = undefined;
</script>

<label class="block min-w-0 text-sm font-medium">
	<span class={hideLabel ? 'sr-only' : 'mb-2 block'}>{label}</span>
	<select
		aria-label={label}
		bind:value
		on:change
		class="w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-normal dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
	>
		<slot />
	</select>
</label>
