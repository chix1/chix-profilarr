import { assertEquals } from '@std/assert';
import { profilePrerequisites, sizeBand } from '$shared/chix/profileReview.ts';

Deno.test('size review distinguishes tiers at equal runtime without changing scores', () => {
	const cinematic = { min: 4, max: 8 };
	assertEquals(sizeBand(12, 2, cinematic, 20), 'within');
	assertEquals(sizeBand(12, 2, { min: 2, max: 4 }, 20), 'above');
	assertEquals(sizeBand(21, 3, cinematic, 20), 'above');
	assertEquals(sizeBand(20, 3, cinematic, 20), 'within');
	assertEquals(sizeBand(21, 3, cinematic), 'within');
	assertEquals(sizeBand(8, 2, cinematic), 'within');
	assertEquals(sizeBand(7.99, 2, cinematic), 'below');
	assertEquals(sizeBand(16, 2, cinematic), 'within');
	assertEquals(sizeBand(16.000000001, 2, cinematic), 'above');
	assertEquals(sizeBand(0, 2, cinematic), 'unknown');
	assertEquals(sizeBand(8, undefined, cinematic), 'unknown');
	assertEquals(sizeBand(8, 2, undefined), 'unknown');
	assertEquals(sizeBand(8, 0, cinematic), 'unknown');
	assertEquals(sizeBand(1, 1, { min: 0.5, max: 1 }), 'within');
});

Deno.test('standalone setup preserves dirty checks and per-profile definitions', () => {
	for (const mask of Array.from({ length: 128 }, (_, i) => i)) {
		const [optIn, sized, defs, media, delay, md, dd] = Array.from(
			{ length: 7 },
			(_, i) => Boolean(mask & (1 << i))
		);
		const issues = profilePrerequisites(optIn, sized, defs, media, delay, md, dd);
		assertEquals(issues.length === 0, (optIn || (media && delay)) && !md && !dd && (!sized || defs));
	}
});
