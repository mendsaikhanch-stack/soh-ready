import { test } from 'node:test';
import assert from 'node:assert/strict';

test('periodOf: ICTown 2026-12-01 14:00 (UB) цагийн тасалбар — зөвхөн энэ удаа', async () => {
  const { periodOf } = await import('../app/lib/finance/period.ts');
  const p = (iso: string, sokh = 2694) => { const r = periodOf(sokh, iso)!; return r.year * 100 + r.month; };
  assert.equal(p('2026-11-30T15:59:00Z'), 202611); // 11/30 23:59 UB
  assert.equal(p('2026-11-30T16:10:00Z'), 202611); // 12/01 00:10 UB — тасалбараас өмнө
  assert.equal(p('2026-12-01T05:59:00Z'), 202611); // 12/01 13:59 UB
  assert.equal(p('2026-12-01T06:00:00Z'), 202612); // 12/01 14:00 UB
  assert.equal(p('2026-12-01T13:00:00+08:00'), 202611);
  assert.equal(p('2026-12-02T01:00:00Z'), 202612);
  assert.equal(p('2026-12-01'), 202612);           // цаггүй огноо — шинэ сар
  assert.equal(p('2027-01-01T02:00:00Z'), 202701); // дараа сар хуанлиараа
  assert.equal(p('2026-12-01T02:00:00Z', 2690), 202612); // бусад СӨХ хөндөгдөхгүй
});
