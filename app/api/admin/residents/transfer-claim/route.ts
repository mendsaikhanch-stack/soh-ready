import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAnyAuth } from '@/app/lib/session-token';
import { DEMO_READONLY_MESSAGE } from '@/app/lib/demo-admin';

// POST /api/admin/residents/transfer-claim { pendingId }
// Өөрөө бүртгүүлсэн (pending_claim) хүн эзэнтэй тоотыг сонгосон бол — дарга «шинэ эзэн / оршин суугч
// мөн» гэж баталбал үндсэн мөрийг (нэхэмжлэх, төлбөр, өр нь хэвээр) энэ хүний нэвтрэх бүртгэлд
// шилжүүлж, хүлээгдэж буй мөрийг устгана. Өмнөх хүний бүртгэл айлгүй болно.
//
// Хүлээгдэж буй мөрд ирсэн «Би шилжүүлсэн» мэдэгдэл, төлбөрийг устгахаас ӨМНӨ үндсэн мөр рүү
// зөөнө (payments, payment_notices нь residents-ээс ON DELETE CASCADE).

const MOVE_TABLES = ['payments', 'payment_notices'] as const;

const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/^0+(?=\d)/, '');

export async function POST(request: Request) {
  const auth = await checkAnyAuth('admin', 'superadmin');
  if (!auth.valid) return NextResponse.json({ error: 'Нэвтрээгүй байна' }, { status: 401 });
  if (auth.demo) return NextResponse.json({ error: DEMO_READONLY_MESSAGE }, { status: 403 });
  const sokhId = auth.sokhId ? parseInt(auth.sokhId, 10) : 0;
  if (!sokhId) return NextResponse.json({ error: 'Session-д sokh_id байхгүй' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const pendingId = Number(body?.pendingId);
  if (!Number.isInteger(pendingId) || pendingId <= 0) return NextResponse.json({ error: 'pendingId шаардлагатай' }, { status: 400 });

  type Row = { id: number; name: string | null; phone: string | null; building: string | null; apartment: string | null;
    auth_user_id: string | null; pending_claim: boolean | null };
  const cols = 'id, name, phone, building, apartment, auth_user_id, pending_claim';
  const { data: p } = await supabaseAdmin.from('residents').select(cols).eq('id', pendingId).eq('sokh_id', sokhId).maybeSingle<Row>();
  if (!p) return NextResponse.json({ error: 'Мөр олдсонгүй' }, { status: 404 });
  if (!p.pending_claim) return NextResponse.json({ error: 'Энэ мөр баталгаажсан байна' }, { status: 400 });
  if (!p.auth_user_id) return NextResponse.json({ error: 'Энэ хүн апп-д бүртгэлгүй байна' }, { status: 400 });

  const { data: same } = await supabaseAdmin.from('residents').select(cols)
    .eq('sokh_id', sokhId).eq('pending_claim', false).neq('id', p.id);
  const mains = ((same || []) as Row[]).filter(r => norm(r.apartment) === norm(p.apartment) && norm(r.building) === norm(p.building));
  if (mains.length !== 1) {
    return NextResponse.json({ error: mains.length ? 'Энэ тоот олон мөртэй — техникийн багт хандана уу' : 'Энэ тоотын үндсэн мөр олдсонгүй' }, { status: 409 });
  }
  const main = mains[0];

  for (const t of MOVE_TABLES) {
    const { error } = await supabaseAdmin.from(t).update({ resident_id: main.id }).eq('resident_id', p.id);
    if (error && !/schema cache|does not exist|PGRST205/i.test(error.message)) {
      console.error('[transfer-claim move]', t, error.message);
      return NextResponse.json({ error: 'Төлбөрийн мэдээллийг зөөж чадсангүй — юу ч өөрчлөгдсөнгүй' }, { status: 500 });
    }
  }

  const { error: upErr } = await supabaseAdmin.from('residents').update({
    auth_user_id: p.auth_user_id,
    name: (p.name || '').trim() || main.name,
    phone: (p.phone || '').trim() || main.phone,
  }).eq('id', main.id);
  if (upErr) {
    console.error('[transfer-claim update]', upErr.message);
    return NextResponse.json({ error: 'Үндсэн мөрийг шинэчилж чадсангүй' }, { status: 500 });
  }

  const { error: delErr } = await supabaseAdmin.from('residents').delete().eq('id', p.id).eq('pending_claim', true);
  if (delErr) console.error('[transfer-claim delete]', delErr.message);

  console.log(`[transfer-claim] admin=${auth.userId} sokh=${sokhId} pending=${p.id} -> main=${main.id}`);
  return NextResponse.json({
    success: true,
    unit: [main.building, main.apartment].filter(Boolean).join(' '),
    previous: { name: main.name, phone: main.phone },
    pendingDeleted: !delErr,
  });
}
