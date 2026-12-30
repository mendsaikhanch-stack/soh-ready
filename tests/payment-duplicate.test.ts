import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alreadyImported, bankCodes, bankPaidNear } from '../app/lib/payments/duplicate.ts';

test('код: өөр хэлбэрийн түлхүүрээс ижил код гарна', () => {
  assert.deepEqual(bankCodes('bank:SX6145293'), ['SX6145293']);
  assert.deepEqual(bankCodes('bank:2026-10-24:55000:SX6145293'), ['SX6145293']);
  assert.deepEqual(bankCodes('QPAY 200000779047099 403 ТООТ'), []);
});

test('өөр форматаар дахин оруулсан хуулга давхардал болно', () => {
  const prior = [{ external_ref: 'bank:SX6145293|2', description: null }];
  assert.equal(alreadyImported('bank:2026-10-24:55000:SX6145293', prior), true);
  assert.equal(alreadyImported('bank:SX9999999', prior), false);
  // банкны SMS-ээр орсон — код нь зөвхөн тайлбарт
  assert.equal(alreadyImported('bank:SX2033536', [{ external_ref: null, description: 'Банкны шилжүүлэг — SX2033536 606' }]), true);
  // кодгүй түлхүүрийг яг таарах шалгалт (дуудагч) шийднэ
  assert.equal(alreadyImported('bank:2026-10-24:55000:606', prior), false);
});

test('ПОС хуваалтын өөр хэсэг давхардал биш, ижил хэсэг давхардал', () => {
  const prior = [{ external_ref: 'bank:XB0106832~1', description: null }, { external_ref: 'bank:XB0106832~2|2', description: null }];
  assert.equal(alreadyImported('bank:XB0106832~3', prior), false);
  assert.equal(alreadyImported('bank:XB0106832~2', prior), true);
  assert.equal(alreadyImported('bank:XB0106832', prior), true);
});

test('мэдэгдлийн орчмын банкны төлбөр', () => {
  const p = (paid_at: string, external_ref: string | null, provider = 'manual') => ({ amount: 55000, paid_at, external_ref, provider });
  const at = '2026-11-30T03:00:00Z';
  assert.equal(bankPaidNear(at, [p('2026-11-29T16:00:00Z', 'bank:SX7834720')]), 55000);
  assert.equal(bankPaidNear(at, [p('2026-11-29T16:00:00Z', null)]), 0);           // өөр мэдэгдэл
  assert.equal(bankPaidNear(at, [p('2026-10-25T04:00:00Z', null, 'bank_sms')]), 0); // өмнөх сар
});
