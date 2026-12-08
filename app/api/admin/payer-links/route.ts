import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAnyAuth } from '@/app/lib/session-token';
import { DEMO_READONLY_MESSAGE } from '@/app/lib/demo-admin';
import { loadPayerLinks, learnPayerLinks } from '@/app/lib/payments/payer-links';

// Хуулгын илгээгч (харьцсан данс) → айл. «И-биллинг ▸ хуулга оруулах» тулгалтад ашиглана.
//   GET  → энэ СӨХ-ийн суралцсан холбоосууд
//   POST { items: [{ payer, resident_id }] } → «өмнө бүртгэгдсэн» мөрүүдээс суралцах
//        (шинээр бүртгэсэн мөрийг /api/admin/payments/import өөрөө суралцдаг)

const MAX_ITEMS = 500;

async function auth() {
  const a = await checkAnyAuth('admin', 'superadmin');
  if (!a.valid) return { err: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const sokhId = a.sokhId ? parseInt(a.sokhId, 10) : 0;
  if (!sokhId) return { err: NextResponse.json({ error: 'Session-д СӨХ тодорхойгүй' }, { status: 403 }) };
  return { sokhId, demo: !!a.demo };
}

export async function GET() {
  const a = await auth();
  if ('err' in a) return a.err;
  const links = await loadPayerLinks(a.sokhId);
  return NextResponse.json({ links });
}

export async function POST(req: NextRequest) {
  const a = await auth();
  if ('err' in a) return a.err;
  if (a.demo) return NextResponse.json({ error: DEMO_READONLY_MESSAGE }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const raw: { payer?: unknown; resident_id?: unknown }[] = Array.isArray(body?.items) ? body.items.slice(0, MAX_ITEMS) : [];
  const items = raw
    .map(i => ({ payer: String(i.payer ?? '').slice(0, 200), residentId: Number(i.resident_id) }))
    .filter(i => i.payer && Number.isInteger(i.residentId) && i.residentId > 0);
  if (!items.length) return NextResponse.json({ learned: 0 });

  // Зөвхөн өөрийн СӨХ-ийн айл
  const ids = [...new Set(items.map(i => i.residentId))];
  const { data } = await supabaseAdmin.from('residents').select('id').eq('sokh_id', a.sokhId).in('id', ids);
  const own = new Set(((data || []) as { id: number }[]).map(r => r.id));
  const ok = items.filter(i => own.has(i.residentId));
  await learnPayerLinks(a.sokhId, ok);
  return NextResponse.json({ learned: ok.length });
}
