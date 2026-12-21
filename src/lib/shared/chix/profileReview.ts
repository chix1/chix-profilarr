/** Read-only comparisons of current title totals against decimal GB/hour budgets. */
export function sizeBand(
	gb: unknown,
	hours: number | undefined,
	tier: { min: number; max: number } | undefined,
	movieCap?: number
) {
	if (
		typeof gb !== 'number' ||
		!Number.isFinite(gb) ||
		gb <= 0 ||
		!hours ||
		!Number.isFinite(hours) ||
		hours <= 0 ||
		!tier
	) {
		return 'unknown';
	}
	const ceiling = Math.min(hours * tier.max, movieCap ?? Infinity);
	// Compare whole bytes so a fractional runtime cannot move an exact boundary.
	const bytes = Math.round(gb * 1e9);
	if (bytes > Math.round(ceiling * 1e9)) return 'above';
	if (bytes < Math.round(Math.min(hours * tier.min, ceiling) * 1e9)) return 'below';
	return 'within';
}

/** Keep the default prerequisites unless the operator explicitly opts out.
 * Never skip unsaved edits or the size selection on profile-sized instances.
 */
export function profilePrerequisites(
	independent: boolean,
	profileItemSizes: boolean,
	hasDefinitions: boolean,
	hasMedia: boolean,
	hasDelay: boolean,
	mediaDirty: boolean,
	delayDirty: boolean
) {
	const issues: string[] = [];
	if (!independent && !hasMedia) {
		issues.push('media management settings');
	} else if (mediaDirty) {
		issues.push('media management settings to be saved');
	}
	if (!independent && !hasDelay) {
		issues.push('a delay profile');
	} else if (delayDirty) {
		issues.push('delay profile settings to be saved');
	}
	if (profileItemSizes && !hasDefinitions) issues.push('a global quality definition');
	return issues;
}
