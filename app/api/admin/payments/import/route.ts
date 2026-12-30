import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAnyAuth } from '@/app/lib/session-token';
import { DEMO_READONLY_MESSAGE } from '@/app/lib/demo-admin';
import { writeAllocatedPayment } from '@/app/lib/payments/allocate';
import { alreadyImported, bankCodes, type PriorPayment } from '@/app/lib/payments/duplicate';
import { learnPayerLinks } from '@/app/lib/payments/payer-links';

// POST /api/admin/payments/import { rows: [{ key, resident_id, amount, description, paid_at, external_ref, payer? }] }
// «И-биллинг ▸ хуулга оруулах» — банкны хуулгын мөрүүдийг төлбөр болгож бичнэ.
//
// Яагаад сервер дээр: өмнө нь клиентээс payments-д invoice_id-гүй мөр нэмдэг байсан тул
// өр хасагдсан ч нэхэмжлэх «төлөөгүй» хэвээр үлдэж, айл тайланд өртэй харагддаг байв
// (ICTown 2026-11-30). Одоо мөр бүрийг /payments/record-ийн адил нээлттэй нэхэмжлэхэд
// ХУУЧНААС нь хуваарилж хаана. paid_at = гүйлгээний огноо (тайлант сар зөв орно).
//
// provider = 'manual': payments_provider_check зөвхөн manual/mock/qpay/wire/bank_sms зөвшөөрнө.
// Хуулгын мөрийг source='ebilling' + external_ref-ээр ялгана.
//
// Мөр тус бүр бие даана — нэг мөр унавал бусад нь орно. Vercel-ийн хугацаанд багтаахын
// тулд клиент 15-аад мөрөөр хувааж илгээнэ.

const MAX_ROWS = 40;

interface InRow {
  key: number;
  resident_id: number;
  amount: number;
  description: string;
  paid_at: string | null;
  external_ref: string;
  /** Хуулгын «Мөнгө илгээгч / Харьцсан данс» — бүртгэгдсэн бол айлтай нь холбож суралцана */
  payer?: string | null;
}

export async function POST(req: NextRequest) {
  const a = await checkAnyAuth('admin', 'superadmin');
  if (!a.valid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const sokhId = a.sokhId ? parseInt(a.sokhId, 10) : 0;
  if (!sokhId) return NextResponse.json({ error: 'Session-д СӨХ тодорхойгүй' }, { status: 403 });
  if (a.demo) return NextResponse.json({ error: DEMO_READONLY_MESSAGE }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const rows: InRow[] = Array.isArray(body?.rows) ? body.rows.slice(0, MAX_ROWS) : [];
  if (!rows.length) return NextResponse.json({ error: 'Мөр алга' }, { status: 400 });

  const ids = [...new Set(rows.map(r => Number(r.resident_id)).filter(Boolean))];
  const { data: res } = await supabaseAdmin
    .from('residents').select('id, debt').eq('sokh_id', sokhId).in('id', ids);
  const residents = new Map(((res || []) as { id: number; debt: number | null }[]).map(r => [r.id, r]));

  // Аль хэдийн орсон түлхүүр (хуваагдсан мөр `${ref}|2` хэлбэртэй)
  const refs = rows.map(r => String(r.external_ref || '')).filter(Boolean);
  const { data: ex } = refs.length
    ? await supabaseAdmin.from('payments').select('external_ref').in('external_ref', refs)
    : { data: [] };
  const existing = new Set(((ex || []) as { external_ref: string }[]).map(e => e.external_ref));

  // Ижил гүйлгээ өөр хэлбэрийн түлхүүрээр эсвэл банкны SMS-ээр орсон байж болно — SX/XB кодоор тулгана.
  // Цуцалсан мөрийг ч тооцно: давхар гэж цуцалсныг дахин оруулахгүй. Алдаа гарвал бичихгүй зогсоно.
  const codes = [...new Set(refs.flatMap(bankCodes))];
  const prior: PriorPayment[] = [];
  if (codes.length) {
    const { data, error } = await supabaseAdmin.from('payments')
      .select('external_ref, description, residents!inner(sokh_id)')
      .eq('residents.sokh_id', sokhId)
      .or(codes.flatMap(c => [`external_ref.ilike.*${c}*`, `description.ilike.*${c}*`]).join(','));
    if (error) return NextResponse.json({ error: 'Давхардал шалгаж чадсангүй. Дахин оролдоно уу.' }, { status: 500 });
    prior.push(...((data || []) as unknown as PriorPayment[]));
  }

  const results: { key: number; ok: boolean; error?: string; applied?: number; advance?: number }[] = [];
  const debtDelta = new Map<number, number>();
  const learned: { payer: string | null | undefined; residentId: number }[] = [];

  for (const r of rows) {
    const residentId = Number(r.resident_id);
    const amount = Math.round(Number(r.amount));
    const ref = String(r.external_ref || '').trim().slice(0, 200);
    if (!residents.has(residentId)) { results.push({ key: r.key, ok: false, error: 'Айл олдсонгүй' }); continue; }
    if (!Number.isFinite(amount) || amount <= 0 || !ref) { results.push({ key: r.key, ok: false, error: 'Дүн буруу' }); continue; }
    if (existing.has(ref) || alreadyImported(ref, prior)) { results.push({ key: r.key, ok: false, error: 'Өмнө бүртгэгдсэн (давхардал) — дахин оруулахгүй' }); continue; }
    const paidAt = r.paid_at && !Number.isNaN(Date.parse(r.paid_at)) ? new Date(r.paid_at).toISOString() : undefined;
    try {
      const out = await writeAllocatedPayment({
        sokhId, residentId, amount,
        description: String(r.description || 'Банкны хуулга').slice(0, 300),
        provider: 'manual', txnPrefix: ref, paidAt, externalRef: ref, source: 'ebilling',
      });
      existing.add(ref);
      debtDelta.set(residentId, (debtDelta.get(residentId) || 0) + amount);
      if (r.payer) learned.push({ payer: String(r.payer).slice(0, 200), residentId });
      results.push({ key: r.key, ok: true, applied: out.applied.filter(x => x.invoice_id).length, advance: out.advance });
    } catch (e) {
      const msg = (e as Error).message || '';
      console.error('[payments/import]', msg, { residentId });
      results.push({
        key: r.key, ok: false,
        error: /duplicate|unique|23505/i.test(msg) ? 'Өмнө бүртгэгдсэн (давхардал) — дахин оруулахгүй' : `Бүртгэхэд алдаа: ${msg.slice(0, 100)}`,
      });
    }
  }

  let debtFailed = 0;
  for (const [id, total] of debtDelta) {
    const cur = Number(residents.get(id)?.debt || 0);
    const { error } = await supabaseAdmin.from('residents').update({ debt: Math.max(0, cur - total) }).eq('id', id);
    if (error) debtFailed++;
  }

  // Илгээгчийн данс → айл (дараагийн хуулгад тоотгүй QR гүйлгээг таних). Унавал импортод нөлөөлөхгүй.
  try { await learnPayerLinks(sokhId, learned); } catch (e) { console.error('[payments/import learn]', (e as Error).message); }

  return NextResponse.json({ results, debtFailed });
}
