import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { boxesToRows, ocrLinesToRows, parseMoney, parseOcrDate, type TextBox, type OcrLine } from '../app/lib/finance/statement-layout.ts';

const box = (text: string, x: number, y: number, w = text.length * 5, page = 1): TextBox => ({ text, x, y, w, h: 8, page });

describe('boxesToRows (PDF)', () => {
  // ХасБанкны хуулгын бүтэц: утга, харьцсан данс олон мөр эзэлнэ; урт нэр дараагийн баганын зааг руу орно
  const boxes: TextBox[] = [
    box('ДАНСНЫ ХУУЛГА', 270, 56),
    box('Огноо', 40, 180), box('Гүйлгээний утга', 105, 180, 59), box('Харьцсан данс', 209, 180, 55), box('Гүйлгээний дугаар', 296, 180, 69),
    box('Орлого', 393, 180, 27), box('Зарлага', 462, 180, 30), box('Үлдэгдэл', 532, 180, 35),
    box('2026-11-11', 34, 204, 36), box('QPAY 200000000000001', 85, 204, 80), box('БАТ ДОРЖ', 189, 204, 99), box('SX1000001', 289, 204, 37),
    box('55,000.00', 405, 204, 31), box('-', 511, 204, 2), box('125,221.93', 546, 204, 35),
    box('12-34', 85, 216, 32), box('ХААН БАНК-1234567890', 189, 216, 81),
    box('2026-11-12', 34, 240, 36), box('Гацуурын чимэглэл', 85, 240, 70), box('ДУЛМАА СҮРЭН', 189, 240, 80), box('SX1000002', 289, 240, 37),
    box('-', 420, 240, 2), box('97,000.00', 495, 240, 31), box('28,221.93', 549, 240, 32),
    box('Хэвлэсэн огноо : 2026-11-20', 34, 400, 120),
  ];
  const rows = boxesToRows(boxes);
  const head = rows.findIndex((r) => r[0] === 'Огноо');

  it('толгой мөрийг 7 багана болгоно (нийлсэн баганыг толгойгоор хуваана)', () => {
    assert.deepEqual(rows[head], ['Огноо', 'Гүйлгээний утга', 'Харьцсан данс', 'Гүйлгээний дугаар', 'Орлого', 'Зарлага', 'Үлдэгдэл']);
  });
  it('олон мөрт гүйлгээг нэг мөр болгож, багана багананд нь залгана', () => {
    assert.deepEqual(rows[head + 1], ['2026-11-11', 'QPAY 200000000000001 12-34', 'БАТ ДОРЖ ХААН БАНК-1234567890', 'SX1000001', '55,000.00', '-', '125,221.93']);
    assert.equal(rows[head + 2][4], '-');
    assert.equal(rows[head + 2][5], '97,000.00');
  });
  it('хол байгаа хөл хэсгийг гүйлгээнд залгахгүй', () => {
    assert.equal(rows[head + 2][1], 'Гацуурын чимэглэл');
  });
});

describe('ocrLinesToRows (зураг)', () => {
  const line = (y: number, ...words: string[]): OcrLine => ({ page: 1, words: words.map((t, i) => ({ text: t, x: i * 60, y, w: 50, h: 20, page: 1 })) });
  const r = ocrLinesToRows([
    line(0, 'ДАНСНЫ', 'ХУУЛГА'),
    line(100, '2026-11-11', 'Эхний', 'үлдэгдэл', '|', '70,221.93'),
    line(130, '2026-11-11', 'QPAY', '200000000000001', '|SX1000001', '55,000.00', '125,221.93|'),
    line(155, '12-34', 'ХААН', 'БАНК-1234567890'),
    line(190, '202611:12', 'Гацуурын', 'чимэглэл', 'SX1000002', '97,000.00', '28,221.93'),
    line(230, '2026-11-12', '1001', 'тоот', 'SX1000003', '55,000.00', '93,221.93'), // үлдэгдэл буруу уншигдсан (83 → 93)
  ]);
  const body = r.rows.slice(r.rows.findIndex((x) => x[0] === 'Огноо') + 1);

  it('орлого, зарлагыг үлдэгдлийн зөрүүгээр ялгана', () => {
    assert.deepEqual(body[1].slice(0, 6), ['2026-11-11', 'QPAY 200000000000001 12-34 ХААН БАНК-1234567890', 'SX1000001', '55,000.00', '', '125,221.93']);
    assert.deepEqual(body[2].slice(2, 6), ['SX1000002', '', '97,000.00', '28,221.93']);
    assert.equal(body[2][0], '2026-11-12');
  });
  it('үлдэгдэлтэй таарахгүй мөрийг анхааруулна', () => {
    assert.equal(r.transactions, 3);
    assert.equal(r.warnings.length, 1);
    assert.match(body[3][6], /таарахгүй/);
  });
  it('мөнгө, огноо таних', () => {
    assert.equal(parseMoney('1,040,221.93|'), 1040221.93);
    assert.equal(parseMoney('55,000'), 55000);
    assert.equal(parseMoney('1001'), null);
    assert.equal(parseMoney('200000000000001'), null);
    assert.equal(parseOcrDate('27.11.2026'), '2026-11-27');
    assert.equal(parseOcrDate('200000001'), null);
  });
});
