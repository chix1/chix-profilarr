<script lang="ts">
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
			<label
				><input type="checkbox" bind:checked={config.protect} /> Schedule backups and require verification
				before upgrades</label
			>
			<label><input type="checkbox" bind:checked={config.watch} /> Watch the media mount</label>
			<label
				><input type="checkbox" bind:checked={config.autoRestore} /> Restore missing tracks after import</label
			>
		</div>
		<div class="gridform">
			<label>Arr path mapped to media mount<input bind:value={config.arrRoot} /></label>
			<label
				>Scan interval in minutes<input type="number" min="1" bind:value={config.interval} /></label
			>
			<label
				>Wait after import in seconds<input
					type="number"
					min="30"
					bind:value={config.settleSeconds}
				/></label
			>
			<label
				>Versions to keep · 0 for all<input type="number" min="0" bind:value={config.keep} /></label
			>
			<label
				>Restore languages · Swedish always included<input bind:value={config.languages} /></label
			>
			<label
				>English policy<select bind:value={config.english}
					><option value="missing">Prefer embedded if suitable</option><option value="external"
						>Always preserve external</option
					><option value="manual">Prioritize corrected copies</option><option value="bazarr"
						>Leave extraction to Bazarr</option
					></select
				></label
			>
			<label
				>Existing external track<select bind:value={config.conflict}
					><option value="skip">Keep and skip</option><option value="review"
						>Keep and flag for review</option
					></select
				></label
			>
		</div>
	</section>
	<section>
		<h2>Bazarr</h2>
		<div class="gridform">
			<label
				>Service URL<input
					type="url"
					placeholder="http://bazarr:6767"
					bind:value={config.bazarrUrl}
				/></label
			>
			<label
				>API key<input
					type="password"
					autocomplete="new-password"
					placeholder={hasBazarr ? 'Stored' : 'Optional'}
					bind:value={keys.bazarr}
				/></label
			>
			<label>Bazarr path for media mount<input bind:value={config.bazarrRoot} /></label>
		</div>
		<div class="options">
			<label><input type="checkbox" bind:checked={config.sync} /> Request SRT synchronization</label
			>
			<label
				><input type="checkbox" bind:checked={config.audio} /> Use first audio track as reference</label
			>
			<label
				><input type="checkbox" bind:checked={config.searchMissing} /> Request missing subtitles when
				Swedish is unavailable</label
			>
		</div>
		<p>Save credentials before testing. Synchronization results need a timing check.</p>
	</section>
{:else}
	<section>
		<h2>Storage-efficient upgrades</h2>
		<div class="options">
			<label
				><input type="checkbox" bind:checked={config.replace} /> Allow selected replacements</label
			>
			<label
				><input type="checkbox" bind:checked={config.autoReplace} /> Automatically select eligible releases
				on schedule</label
			>
		</div>
		<p>
			Both actions require instance actions enabled in Dynamic Profiles. Each grab rechecks live Arr
			approval and uses one additional search.
		</p>
		<div class="gridform">
			{#each limits as [key, label]}
				<label>{label}<input type="number" step="any" bind:value={config[key]} /></label>
			{/each}
			<label
				>Allowed resolutions<input
					placeholder="1080, 2160"
					bind:value={config.resolutions}
				/></label
			>
			<label>Allowed codecs<input placeholder="HEVC, AV1" bind:value={config.codecs} /></label>
			<label
				>Required HDR · any listed<input placeholder="HDR10, DV" bind:value={config.hdr} /></label
			>
		</div>
		<p>
			Leave text filters empty for any. For packs, size limits apply to the estimated average per
			episode. Codec and HDR matches use release labels.
		</p>
	</section>
{/if}
