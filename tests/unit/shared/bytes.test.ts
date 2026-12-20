import { assertEquals } from '@std/assert';
import { exactBytes, formatBytes, fromGB, fromGiB } from '$shared/utils/bytes.ts';

Deno.test('storage sizes use decimal units, two decimals and no trailing zeros', () => {
	const f = (gb: number, signed = false) => formatBytes(fromGB(gb), { locale: 'en-US', signed });
	const cases: [number, string][] = [
		[31810.95, '31.81 TB'],
		[12500, '12.5 TB'],
		[1500, '1.5 TB'],
		[1000, '1 TB'],
		[850, '850 GB'],
		[12.5, '12.5 GB'],
		[5.378, '5.38 GB'],
		[0.85, '850 MB'],
		[0.35, '350 MB'],
		[0, '0 B'],
		[999.999, '1 TB'],
		[2_500_000, '2.5 PB']
	];
	for (const [gb, expected] of cases) assertEquals(f(gb), expected, String(gb));
	assertEquals(f(-12.5), '-12.5 GB');
	assertEquals(f(12.5, true), '+12.5 GB');
	assertEquals(f(0, true), '0 B');
	assertEquals(formatBytes(512, { locale: 'en-US' }), '512 B');
	assertEquals(formatBytes(1500, { locale: 'en-US' }), '1.5 KB');
	assertEquals(formatBytes(undefined), 'Unknown');
	assertEquals(formatBytes(NaN, { empty: '-' }), '-');
	assertEquals(formatBytes(fromGB(31810.95), { locale: 'sv-SE' }), '31,81 TB');
	assertEquals(formatBytes(fromGiB(1), { locale: 'en-US' }), '1.07 GB');
	assertEquals(exactBytes(fromGB(1.5), 'en-US'), '1,500,000,000 bytes');
});
