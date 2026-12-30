import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSuspects, reconcile } from '../app/lib/payments/statement-check.ts';

const row = (o = {}) => ({ key: 1, residentId: 10, apartment: '909', name: 'Болд', payer: '', amount: 110000, day: '2026-11-14', ...o });
const prior = (o = {}) => ({ index: 0, residentId: 20, apartment: '909', name: 'Туяа', amount: 110000, day: '2026-11-15', ...o });

test('өөр байрны ижил тоотод ижил дүнтэй мэдэгдэл байвал сэжигтэй', () => {
  assert.equal(findSuspects([row()], [prior()]).get(1)?.kind, 'same_apartment');
  assert.equal(findSuspects([row({ apartment: '0909' })], [prior()]).size, 1);
  assert.equal(findSuspects([row()], [prior({ amount: 55000 })]).size, 0);
  assert.equal(findSuspects([row()], [prior({ apartment: '910' })]).size, 0);
});

test('ижил айлд өөр дүнтэй мэдэгдэл байвал сэжигтэй (110,000 гэсэн ч 55,000 орсон)', () => {
  assert.equal(findSuspects([row({ amount: 55000 })], [prior({ residentId: 10 })]).get(1)?.kind, 'same_unit');
});

test('илгээгчийн нэр өөр айлынхтай таарч, дүн ижил', () => {
  const r = row({ payer: 'НАРМАНДАХ БАТСҮХ ХААН БАНК-5000000001' });
  assert.equal(findSuspects([r], [prior({ apartment: '1207', name: 'Нармандах' })]).get(1)?.kind, 'payer_name');
});

test('илгээгч нь оноосон айлынхаа нэртэй таарвал өөр айлтай тулгахгүй', () => {
  const r = row({ name: 'Нармандах', payer: 'НАРМАНДАХ БАТСҮХ' });
  assert.equal(findSuspects([r], [prior()]).size, 0);
  assert.equal(findSuspects([r], [prior({ residentId: 10, amount: 55000 })]).size, 1);
});

test('хугацаанаас гадуур бол сэжиггүй; олон таарвал ижил айл түрүүлнэ', () => {
  assert.equal(findSuspects([row()], [prior({ day: '2026-12-10' })]).size, 0);
  assert.equal(findSuspects([row()], [prior({ day: '2026-11-08' })]).size, 0);
  assert.equal(findSuspects([row()], [prior(), prior({ index: 7, residentId: 10, amount: 55000 })]).get(1)?.priorIndex, 7);
});

test('тулгалт: зөвхөн хуулгын хугацааны төлбөрийг тоолно', () => {
  const app = new Map([['2026-11-30', 99], ['2026-12-01', 55000], ['2026-12-03', 110000], ['2026-12-04', 99]]);
  assert.deepEqual(reconcile([{ day: '2026-12-01', amount: 55000 }, { day: '2026-12-03', amount: 55000 }], app),
    { from: '2026-12-01', to: '2026-12-03', bank: 110000, app: 165000, diff: 55000 });
  assert.equal(reconcile([{ day: null, amount: 1 }], app), null);
});
