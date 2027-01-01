import { test } from 'node:test';
import assert from 'node:assert/strict';
import { residentPastDebt } from '../app/lib/resident-debt.ts';

const now = new Date(2027, 0, 1);
const inv = (year: number, month: number, status: string, amount: number, paid: number) =>
  ({ year, month, status, amount, paid_amount: paid });

test('бүх нэхэмжлэх төлөгдсөн бол хоцрогдсон residents.debt-ийг үл тооцно', () => {
  assert.equal(residentPastDebt(45000, [inv(2026, 11, 'paid', 45000, 45000), inv(2026, 12, 'paid', 117000, 117000)], now), 0);
});

test('дутуу төлсөн, хэтэрсэн нэхэмжлэхийн үлдэгдэл; цуцалсныг тооцохгүй', () => {
  const list = [inv(2026, 11, 'cancelled', 45000, 0), inv(2026, 12, 'partial', 117000, 72000), inv(2026, 10, 'overdue', 45000, 0)];
  assert.equal(residentPastDebt(0, list, now), 90000);
});

test('энэ сарын хугацаа болоогүй нэхэмжлэх өр биш', () => {
  assert.equal(residentPastDebt(0, [{ ...inv(2027, 1, 'pending', 45000, 0), due_date: '2027-01-25' }], now), 0);
});

test('нэхэмжлэхгүй айлд эхний үлдэгдэл хэвээр', () => {
  assert.equal(residentPastDebt(704900, [], now), 704900);
});
