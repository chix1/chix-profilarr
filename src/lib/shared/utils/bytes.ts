// Human-readable storage sizes. Decimal units throughout: 1 TB = 1,000 GB.
// Keep raw byte values for sorting and calculations; format only for display.
const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

export const GB = 1e9;
/** Bytes from a binary size such as Arr's GiB values (1 GiB = 1,073,741,824 bytes). */
export const fromGiB = (gib: number) => gib * 1024 ** 3;
export const fromGB = (gb: number) => gb * GB;

export type ByteFormat = {
	/** Show a leading + for positive values, for differences. */
	signed?: boolean;
	/** BCP 47 locale. Defaults to the runtime's locale. */
	locale?: string;
	/** Text for a missing or invalid value. */
	empty?: string;
};

/**
 * 31_810_950_000_000 → "31.81 TB", 850_000_000 → "850 MB", 0 → "0 B".
 * At most two decimals, no trailing zeros, always a space before the unit.
 */
export function formatBytes(bytes: number | null | undefined, options: ByteFormat = {}) {
	if (bytes == null || !Number.isFinite(bytes)) return options.empty ?? 'Unknown';
	const sign = bytes < 0 ? '-' : options.signed && bytes > 0 ? '+' : '';
	let value = Math.abs(bytes);
	if (value === 0) return '0 B';
	let unit = 0;
	while (value >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit++;
	}
	// 999.999 GB rounds to 1000 GB; show it as 1 TB instead.
	if (Math.round(value * 100) / 100 >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit++;
	}
	const number = new Intl.NumberFormat(options.locale, {
		maximumFractionDigits: unit === 0 ? 0 : 2,
		minimumFractionDigits: 0
	}).format(value);
	return `${sign}${number} ${units[unit]}`;
}
/** Exact byte count for tooltips, such as "31,810,950,000,000 bytes". */
export function exactBytes(bytes: number | null | undefined, locale?: string) {
	if (bytes == null || !Number.isFinite(bytes)) return '';
	return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(bytes))} bytes`;
}
