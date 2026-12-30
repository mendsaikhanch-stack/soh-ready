// Хуулга оруулахын өмнөх хоёр хамгаалалт (DB-гүй, тест: tests/statement-check.test.ts).
//
// ICTown 2026-12-30-ны аудит: давхардлын дийлэнх нь (1) хуулгын мөр БУРУУ байрны ижил тоотод орсон,
// (2) мэдэгдлийн дүн банкинд орсноос өөр байсан тул «ижил айл + ижил дүн» шалгалтаар баригдаагүй.
import { payerNameWords } from './payer-key.ts';

export const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86400000);

export interface CheckRow { key: number; residentId: number; apartment: string; name: string; payer: string; amount: number; day: string }
/** Банкны кодгүй бүртгэгдсэн төлбөр (мэдэгдэл, гараар); index = priors доторх байр */
export interface CheckPrior { index: number; residentId: number; apartment: string; name: string; amount: number; day: string }
export interface Suspect { priorIndex: number; kind: 'same_unit' | 'same_apartment' | 'payer_name' }

const apt = (s: string) => String(s ?? '').trim().toUpperCase().replace(/^0+(?=\d)/, '');

/**
 * Бүртгэх гэж буй мөр бүрд «энэ мөнгө аль хэдийн бүртгэгдсэн байж магадгүй» төлбөрийг олно.
 *  same_unit      — энэ айлд ойролцоо өдөр ӨӨР дүнтэй төлбөр бий
 *  same_apartment — өөр байрны ижил тоотод ИЖИЛ дүнтэй
 *  payer_name     — илгээгчийн нэртэй таарах өөр айлд ИЖИЛ дүнтэй
 * priors-д ижил айл + ижил дүнгээр аль хэдийн тулгагдсаныг ОРУУЛАХГҮЙ (дуудагч шүүнэ).
 */
export function findSuspects(rows: CheckRow[], priors: CheckPrior[]): Map<number, Suspect> {
  const out = new Map<number, Suspect>();
  const words = priors.map((p) => new Set(payerNameWords(p.name)));
  for (const r of rows) {
    const d = dayNum(r.day);
    const rw = payerNameWords(r.payer);
    // Илгээгч нь оноосон айлынхаа нэртэй таарч байвал айл зөв — өөр айлтай тулгаж дэмий асуухгүй
    const own = new Set(payerNameWords(r.name));
    const ownPays = rw.some((w) => own.has(w));
    let best: { s: Suspect; rank: number; dist: number } | null = null;
    priors.forEach((p, i) => {
      const diff = dayNum(p.day) - d; // мэдэгдлийг ихэвчлэн шилжүүлснээс хойш баталдаг
      if (diff < -3 || diff > 20) return;
      const equal = Math.abs(p.amount - r.amount) < 0.5;
      const kind: Suspect['kind'] | null = p.residentId === r.residentId ? 'same_unit'
        : ownPays ? null : equal && apt(p.apartment) === apt(r.apartment) ? 'same_apartment'
          : equal && rw.some((w) => words[i].has(w)) ? 'payer_name' : null;
      if (!kind) return;
      const rank = kind === 'same_unit' ? 0 : kind === 'same_apartment' ? 1 : 2;
      const dist = Math.abs(diff);
      if (!best || rank < best.rank || (rank === best.rank && dist < best.dist)) best = { s: { priorIndex: p.index, kind }, rank, dist };
    });
    if (best) out.set(r.key, (best as { s: Suspect }).s);
  }
  return out;
}

export interface Reconciliation { from: string; to: string; bank: number; app: number; diff: number }

/** Хуулгын хугацаанд: банкны орлого ба апп-д бүртгэсэн (айлын төлбөр + хуулгаас орсон бусад орлого) */
export function reconcile(bankRows: { day: string | null; amount: number }[], appByDay: Map<string, number>): Reconciliation | null {
  const days = bankRows.map((r) => r.day).filter((d): d is string => !!d).sort();
  if (!days.length) return null;
  const from = days[0], to = days[days.length - 1];
  const bank = bankRows.reduce((s, r) => s + r.amount, 0);
  let app = 0;
  for (const [day, sum] of appByDay) if (day >= from && day <= to) app += sum;
  return { from, to, bank, app, diff: app - bank };
}
