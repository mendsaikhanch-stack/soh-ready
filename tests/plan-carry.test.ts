import { test } from 'node:test';
import assert from 'node:assert/strict';

const plan = (month: number, category: string, planned_amount: number, year = 2026) => ({ year, month, category, planned_amount });
const exp = (month: number, category: string, amount: number, year = 2026) => ({ year, month, category, amount });

test('planCarry: төлөгдөөгүй лифт дараа сард өглөг болж шилжинэ (ICTown 2026-10/11)', async () => {
  const { planCarry } = await import('../app/lib/finance/plan-carry.ts');
  const plans = [plan(10, 'elevator', 1496000), plan(11, 'elevator', 1496000)];
  const expenses = [exp(11, 'elevator', 1496000), exp(11, 'elevator', 20000)]; // 10-р сарынхыг 11/19-нд төлсөн

  const [oct] = planCarry(plans, expenses, 2026, 10);
  assert.equal(oct.carryIn, 0);
  assert.equal(oct.paid, 0);
  assert.equal(oct.carryOut, 1496000);

  const [nov] = planCarry(plans, expenses, 2026, 11);
  assert.equal(nov.carryIn, 1496000);
  assert.equal(nov.due, 2992000);
  assert.equal(nov.paid, 1516000);
  assert.equal(nov.paidToCarry, 1496000);
  assert.equal(nov.carryOut, 1476000);

  // 12-р сард төлөвлөгөө оруулаагүй ч шилжсэн өглөг харагдана
  const [dec] = planCarry(plans, expenses, 2026, 12);
  assert.equal(dec.hasPlan, false);
  assert.equal(dec.carryIn, 1476000);
  assert.equal(dec.carryOut, 1476000);
});

test('planCarry: чөлөөт ангиллын зарцуулаагүй төсөв шилжихгүй, хэтрэлт урьдчилгаа болохгүй', async () => {
  const { planCarry, planCarryTotals } = await import('../app/lib/finance/plan-carry.ts');
  const plans = [plan(10, 'repair', 1000000), plan(11, 'repair', 1000000), plan(10, 'garbage', 500000), plan(11, 'garbage', 500000)];
  const expenses = [exp(10, 'garbage', 900000), exp(11, 'repair', 300000), exp(11, 'bank_fee', 2600)];

  const nov = planCarry(plans, expenses, 2026, 11);
  const repair = nov.find(r => r.category === 'repair')!;
  assert.equal(repair.carryIn, 0);
  assert.equal(repair.remaining, 700000);
  assert.equal(repair.carryOut, 0);

  const garbage = nov.find(r => r.category === 'garbage')!;
  assert.equal(garbage.carryIn, 0); // 10-р сарын 400,000 хэтрэлт урьдчилгаа болохгүй
  assert.equal(garbage.carryOut, 500000);

  const fee = nov.find(r => r.category === 'bank_fee')!; // төлөвлөөгүй зардал
  assert.equal(fee.hasPlan, false);
  assert.equal(fee.over, 2600);

  const t = planCarryTotals(nov);
  assert.deepEqual(t, { planned: 1500000, carryIn: 0, due: 1500000, paid: 302600, carryOut: 500000, saved: 700000, over: 2600 });
});

test('planCarry: он дамжина', async () => {
  const { planCarry } = await import('../app/lib/finance/plan-carry.ts');
  const rows = planCarry([plan(12, 'si', 100, 2026)], [exp(1, 'si', 40, 2027)], 2027, 1);
  assert.equal(rows[0].carryIn, 100);
  assert.equal(rows[0].carryOut, 60);
});
