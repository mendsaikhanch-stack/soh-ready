import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAnyAuth } from '@/app/lib/session-token';
import { DEMO_READONLY_MESSAGE } from '@/app/lib/demo-admin';
import { relinkResidentToPhone } from '@/app/lib/resident-auth-link';

// POST /api/admin/residents/relink { residentIds: number[] }
// Дарга айлын утсыг сольсны дараа (засах цонх, CSV) дуудагдана: мөрийг шинэ дугаарын нэвтрэх
// бүртгэлтэй холбоно, эсвэл хуучин хүний бүртгэлээс салгана. Дүрэм: app/lib/resident-auth-link.ts

const MAX = 100;

export async function POST(request: Request) {
  const auth = await checkAnyAuth('admin', 'superadmin');
  if (!auth.valid) return NextResponse.json({ error: 'Нэвтрээгүй байна' }, { status: 401 });
  if (auth.demo) return NextResponse.json({ error: DEMO_READONLY_MESSAGE }, { status: 403 });
  const sokhId = auth.sokhId ? parseInt(auth.sokhId, 10) : 0;
  if (!sokhId) return NextResponse.json({ error: 'Session-д sokh_id байхгүй' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const ids: number[] = (Array.isArray(body?.residentIds) ? body.residentIds : [])
    .map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, MAX);
  if (!ids.length) return NextResponse.json({ error: 'residentIds шаардлагатай' }, { status: 400 });

  // Зөвхөн session-ий СӨХ-ийн айл (superadmin ч гэсэн тухайн СӨХ-ийн хүрээнд ажиллана)
  const { data: rows } = await supabaseAdmin.from('residents')
    .select('id, apartment, building, phone, auth_user_id').eq('sokh_id', sokhId).in('id', ids);

  const results = [];
  for (const r of (rows || []) as { id: number; apartment: string; building: string | null; phone: string | null; auth_user_id: string | null }[]) {
    try {
      const out = await relinkResidentToPhone(r);
      if (out.status === 'linked' || out.status === 'unlinked') {
        console.log(`[relink] admin=${auth.userId} resident=${r.id} sokh=${sokhId} ${out.status}`);
      }
      results.push({ id: r.id, unit: [r.building, r.apartment].filter(Boolean).join(' '), ...out });
    } catch (e) {
      console.error('[relink]', r.id, (e as Error).message);
      results.push({ id: r.id, unit: [r.building, r.apartment].filter(Boolean).join(' '), status: 'error' });
    }
  }
  return NextResponse.json({ results });
}
