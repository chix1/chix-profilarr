<script lang="ts">
	import NumberInput from '$ui/form/NumberInput.svelte';
	import Toggle from '$ui/toggle/Toggle.svelte';
	import FormInput from '$ui/form/FormInput.svelte';
	import NativeChoice from '$ui/form/NativeChoice.svelte';
	import type { Settings, Secrets } from '$shared/chix/settings';
	export let config: Settings;
	export let keys: Secrets;
	export let subtitles: boolean;
	export let hasBazarr: boolean;
	const limits = [
		['minGB', 'Minimum total saving · GB'],
		['minPercent', 'Minimum saving · %'],
		['minScore', 'Minimum candidate score'],
		['improvement', 'Minimum score gain'],
		['maxGB', 'Maximum GB · 0 for no limit'],
		['rangeMin', 'Preferred minimum GB'],
		['rangeMax', 'Preferred maximum GB'],
		['perMinutes', 'Scale to minutes · 0 for absolute'],
		['daily', 'Replacements per 24 hours'],
		['replaceHours', 'Cooldown in hours'],
		['concurrent', 'Concurrent replacements'],
		['searches', 'Release searches per 24 hours']
	] as const;
</script>

{#if subtitles}
	<section>
		<h2>Subtitle Protection</h2>
		<p>
			Back up sidecars continuously before Arr imports. The backup volume must be separate from the
			media mount.
		</p>
		<div class="options">
			<Toggle
				bind:checked={config.protect}
				label="Schedule backups and require verification before upgrades"
			/>
			<Toggle bind:checked={config.watch} label="Watch the media mount" />
			<Toggle bind:checked={config.autoRestore} label="Restore missing tracks after import" />
		</div>
		<div class="gridform">
			<FormInput
				label="Arr path mapped to media mount"
				name="config-arrRoot"
				bind:value={config.arrRoot}
			/>
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Scan interval in minutes</span><NumberInput
					name="config-interval"
					min={1}
					bind:value={config.interval}
				/>
			</div>
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Wait after import in seconds</span><NumberInput
					name="config-settleSeconds"
					min={30}
					bind:value={config.settleSeconds}
				/>
			</div>
			<div class="min-w-0">
				<span class="mb-2 block font-medium">Versions to keep · 0 for all</span><NumberInput
					name="config-keep"
					min={0}
					bind:value={config.keep}
				/>
			</div>
			<FormInput
				label="Restore languages · Swedish always included"
				name="config-languages"
				bind:value={config.languages}
			/>
			<NativeChoice label="English policy" bind:value={config.english}
				><option value="missing">Prefer embedded if suitable</option><option value="external"
					>Always preserve external</option
				><option value="manual">Prioritize corrected copies</option><option value="bazarr"
					>Leave extraction to Bazarr</option
				></NativeChoice
			>
			<NativeChoice label="Existing external track" bind:value={config.conflict}
				><option value="skip">Keep and skip</option><option value="review"
					>Keep and flag for review</option
				></NativeChoice
			>
		</div>
	</section>
	<section>
		<h2>Bazarr</h2>
		<div class="gridform">
			<FormInput
				label="Service URL"
				name="config-bazarrUrl"
				type="url"
				placeholder="http://bazarr:6767"
				bind:value={config.bazarrUrl}
			/>
			<FormInput
				label="API key"
				name="keys-bazarr"
				type="password"
				autocomplete="new-password"
				placeholder={hasBazarr ? 'Stored' : 'Optional'}
				bind:value={keys.bazarr}
			/>
			<FormInput
				label="Bazarr path for media mount"
				name="config-bazarrRoot"
				bind:value={config.bazarrRoot}
			/>
		</div>
		<div class="options">
			<Toggle bind:checked={config.sync} label="Request SRT synchronization" />
			<Toggle bind:checked={config.audio} label="Use first audio track as reference" />
			<Toggle
				bind:checked={config.searchMissing}
				label="Request missing subtitles when Swedish is unavailable"
			/>
		</div>
		<p>Save credentials before testing. Synchronization results need a timing check.</p>
	</section>
{:else}
	<section>
		<h2>Storage-efficient upgrades</h2>
		<div class="options">
			<Toggle bind:checked={config.replace} label="Allow selected replacements" />
			<Toggle
				bind:checked={config.autoReplace}
				label="Automatically select eligible releases on schedule"
			/>
		</div>
		<p>
			Both actions require instance actions enabled in Dynamic Profiles. Each grab rechecks live Arr
			approval and uses one additional search.
		</p>
		<div class="gridform">
			{#each limits as [key, label]}
				<div class="min-w-0">
					<span class="mb-2 block font-medium">{label}</span><NumberInput
						name={key}
						step={0.1}
						maxDecimals={4}
						bind:value={config[key]}
					/>
				</div>
			{/each}
			<FormInput
				label="Allowed resolutions"
				name="config-resolutions"
				placeholder="1080, 2160"
				bind:value={config.resolutions}
			/>
			<FormInput
				label="Allowed codecs"
				name="config-codecs"
				placeholder="HEVC, AV1"
				bind:value={config.codecs}
			/>
			<FormInput
				label="Required HDR · any listed"
				name="config-hdr"
				placeholder="HDR10, DV"
				bind:value={config.hdr}
			/>
		</div>
		<p>
			Leave text filters empty for any. For packs, size limits apply to the estimated average per
			episode. Codec and HDR matches use release labels.
		</p>
	</section>
{/if}
