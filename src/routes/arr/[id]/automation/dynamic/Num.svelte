<script lang="ts">
	import NumberInput from '$ui/form/NumberInput.svelte';
	export let label: string;
	export let name: string;
	export let value: number;
	export let step = 1;
	export let min = 0;
	export let max: number | undefined = undefined;
	export let hideLabel = false;
</script>

<div class="min-w-0">
	<span class={hideLabel ? 'sr-only' : 'mb-2 block text-sm font-medium'}>{label}</span><NumberInput
		{name}
		{step}
		{min}
		{max}
		maxDecimals={step < 1 ? 3 : 0}
		bind:value
	/>
</div>
