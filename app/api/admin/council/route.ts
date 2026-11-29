import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAnyAuth } from '@/app/lib/session-token';
import { councilLimiter } from '@/app/lib/rate-limit';
import { DEMO_READONLY_MESSAGE } from '@/app/lib/demo-admin';
import { normalizePhone } from '@/app/lib/vote-ticket';
import { clientIp } from '@/app/lib/council';

// /api/admin/council
//   POST { action:'set', resident_id, council:'board'|'audit'|null, position? }
//        → оршин суугчийг ТУЗ / Хяналт гэж тэмдэглэх (эсвэл хасах)
//   POST { action:'add', council, name, phone, position? }
//        → Цахим ТУЗ хуудаснаас нэр, утсаар нэмэх. Тэр утастай оршин суугч СӨХ-д ганц
//          байвал шууд холбоно (апп дээр «🏛 Зөвлөл» нээгдэнэ), үгүй бол линкээр санал өгөх гишүүн.
//   POST { action:'link', member_id, resident_id }
//        → гараар нэмсэн гишүүнийг дараа нь бүртгүүлсэн оршин суугчтай холбох
//   GET  ?view=chat&after=<id>         → зөвлөлийн чат
//   POST { action:'chat', body }        → даргын мессеж

type Council = 'board' | 'audit';

/**
 * Оршин суугчийг ТУЗ / Хяналт гэж тэмдэглэнэ. Эрх шалгахад тэмдэглэх үеийн утсыг (residents.phone)
 * хадгална — дараа нь өөр хүн тоотыг «авбал» утас зөрж эрх нээгдэхгүй (app/lib/council.ts).
 */
async function markResident(
  sokhId: number, residentId: number, council: Council,
  opts: { position?: string | null; name?: string | null } = {},
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: r } = await supabaseAdmin
    .from('residents').select('id, sokh_id, name, phone').eq('id', residentId).maybeSingle();
  if (!r || Number(r.sokh_id) !== sokhId) return { ok: false, status: 404, error: 'Оршин суугч олдсонгүй' };

  const phone = normalizePhone(String(r.phone || ''));
  if (phone.length !== 8) {
    return { ok: false, status: 400, error: 'Энэ оршин суугчид 8 оронтой утас бүртгэгдээгүй байна — эхлээд утсыг нь оруулна уу' };
  }
  const name = String(opts.name || '').trim() || String(r.name || '').trim() || phone;
  // Албан тушаал: ирээгүй бол өмнөх тэмдэглэгээ эсвэл ижил утастай гараар нэмсэн
  // мөрийнхийг авна (шингээх үед «ТУЗ-н дарга» гэх мэт нь арилдаг байсан).
  let position = opts.position ? String(opts.position).trim().slice(0, 60) : null;
  if (!position) {
    const { data: prev } = await supabaseAdmin
      .from('board_members').select('position, resident_id')
      .eq('sokh_id', sokhId)
      .or(`resident_id.eq.${residentId},and(phone_number.eq.${phone},resident_id.is.null)`);
    const rows = (prev as { position: string | null; resident_id: number | null }[]) || [];
    position = (rows.find((x) => x.resident_id === residentId)?.position
      || rows.find((x) => x.resident_id == null)?.position) ?? null;
  }

  // Өмнөх тэмдэглэгээг арилгаад, ижил утастай гараар нэмсэн (resident_id-гүй) мөрийг шингээнэ
  await supabaseAdmin.from('board_members').delete().eq('sokh_id', sokhId).eq('resident_id', residentId);
  await supabaseAdmin.from('board_members').delete()
    .eq('sokh_id', sokhId).eq('phone_number', phone).is('resident_id', null);

  const { error } = await supabaseAdmin.from('board_members').insert({
    sokh_id: sokhId,
    council,
    full_name: name,
    phone_number: phone, // тэмдэглэх үеийн утас — эрх шалгахад тулгана
    position,
    resident_id: residentId,
  });
  if (error) {
    console.error('[admin/council] mark', error.message);
    return {
      ok: false, status: 500,
      error: error.code === '23505'
        ? 'Энэ утас өөр гишүүнд бүртгэлтэй байна'
        : 'Хадгалж чадсангүй (миграц ажиллуулсан эсэхийг шалгана уу)',
    };
  }
  return { ok: true };
}

/** СӨХ-д энэ утастай (баталгаажсан) оршин суугчид */
async function residentsByPhone(sokhId: number, phone: string) {
  const { data } = await supabaseAdmin
    .from('residents').select('id, name, apartment, building, phone, pending_claim')
    .eq('sokh_id', sokhId).like('phone', `%${phone}%`);
  const rows = (data as { id: number; name: string; apartment: string; building: string | null; phone: string | null; pending_claim: boolean | null }[]) || [];
  const exact = rows.filter((x) => normalizePhone(String(x.phone || '')) === phone);
  const confirmed = exact.filter((x) => !x.pending_claim);
  return confirmed.length ? confirmed : exact;
}

async function auth(req: NextRequest) {
  const rl = councilLimiter.check(clientIp(req));
  if (!rl.allowed) {
    return { error: NextResponse.json({ error: `Хэт олон хүсэлт. ${rl.retryAfterSec}с хүлээнэ үү` }, { status: 429 }) };
  }
  const a = await checkAnyAuth('admin', 'superadmin');
  if (!a.valid) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const sokhId = a.sokhId ? parseInt(a.sokhId, 10) : 0;
  if (!sokhId) return { error: NextResponse.json({ error: 'Session-д СӨХ тодорхойгүй' }, { status: 403 }) };
  return { sokhId, demo: !!a.demo };
}

export async function GET(req: NextRequest) {
  const a = await auth(req);
  if ('error' in a) return a.error;
  if (req.nextUrl.searchParams.get('view') !== 'chat') {
    return NextResponse.json({ error: 'view буруу' }, { status: 400 });
  }
  const after = parseInt(req.nextUrl.searchParams.get('after') || '', 10) || 0;
  let q = supabaseAdmin
    .from('board_chat_messages')
    .select('id, resident_id, author_name, author_role, body, created_at')
    .eq('sokh_id', a.sokhId);
  q = after ? q.gt('id', after).order('id', { ascending: true }).limit(100) : q.order('id', { ascending: false }).limit(100);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: 'Чат ачаалж чадсангүй (миграц ажиллуулсан эсэхийг шалгана уу)' }, { status: 500 });
  const rows = data || [];
  return NextResponse.json({ messages: after ? rows : rows.reverse() });
}

export async function POST(req: NextRequest) {
  const a = await auth(req);
  if ('error' in a) return a.error;
  if (a.demo) return NextResponse.json({ error: DEMO_READONLY_MESSAGE }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'JSON буруу' }, { status: 400 }); }

  try {
    if (body.action === 'chat') {
      const text = String(body.body || '').trim().slice(0, 2000);
      if (!text) return NextResponse.json({ error: 'Хоосон мессеж' }, { status: 400 });
      const { data, error } = await supabaseAdmin
        .from('board_chat_messages')
        .insert({ sokh_id: a.sokhId, resident_id: null, author_name: 'СӨХ-ийн дарга', author_role: 'admin', body: text })
        .select('id, resident_id, author_name, author_role, body, created_at')
        .single();
      if (error) return NextResponse.json({ error: 'Илгээж чадсангүй' }, { status: 500 });
      return NextResponse.json({ message: data });
    }

    if (body.action === 'add') {
      const council: Council | null = body.council === 'board' || body.council === 'audit' ? body.council : null;
      const name = String(body.name || '').trim().slice(0, 100);
      const phone = normalizePhone(String(body.phone || ''));
      const position = body.position ? String(body.position).trim().slice(0, 60) : null;
      if (!council) return NextResponse.json({ error: 'ТУЗ эсвэл Хяналт сонгоно уу' }, { status: 400 });
      if (!name) return NextResponse.json({ error: 'Нэр оруулна уу' }, { status: 400 });
      if (phone.length !== 8) return NextResponse.json({ error: 'Утас 8 оронтой байна' }, { status: 400 });

      const matches = await residentsByPhone(a.sokhId, phone);
      if (matches.length === 1) {
        const m = matches[0];
        const res = await markResident(a.sokhId, m.id, council, { position, name });
        if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
        return NextResponse.json({
          ok: true,
          linked: { id: m.id, name: m.name, apartment: m.apartment, building: m.building },
        });
      }

      const { error } = await supabaseAdmin.from('board_members').insert({
        sokh_id: a.sokhId, council, full_name: name, phone_number: phone, position,
      });
      if (error) {
        return NextResponse.json({
          error: error.code === '23505' ? 'Энэ дугаар аль хэдийн бүртгэлтэй' : 'Хадгалж чадсангүй',
        }, { status: error.code === '23505' ? 409 : 500 });
      }
      return NextResponse.json({ ok: true, linked: null, ambiguous: matches.length > 1 ? matches.length : 0 });
    }

    if (body.action === 'link') {
      const memberId = parseInt(String(body.member_id), 10);
      const residentId = parseInt(String(body.resident_id), 10);
      if (!memberId || !residentId) return NextResponse.json({ error: 'member_id, resident_id шаардлагатай' }, { status: 400 });
      const { data: m } = await supabaseAdmin
        .from('board_members').select('id, council, full_name, position, phone_number')
        .eq('id', memberId).eq('sokh_id', a.sokhId).maybeSingle();
      if (!m) return NextResponse.json({ error: 'Гишүүн олдсонгүй' }, { status: 404 });
      // Гараар нэмсэн мөрийг устгаад оршин суугчийн одоогийн утсаар тэмдэглэнэ
      await supabaseAdmin.from('board_members').delete().eq('id', memberId).eq('sokh_id', a.sokhId);
      const res = await markResident(a.sokhId, residentId, m.council as Council, { position: m.position, name: m.full_name });
      if (!res.ok) {
        // Буцааж сэргээнэ — гишүүн алга болох ёсгүй
        await supabaseAdmin.from('board_members').insert({
          sokh_id: a.sokhId, council: m.council, full_name: m.full_name, phone_number: m.phone_number, position: m.position,
        });
        return NextResponse.json({ error: res.error }, { status: res.status });
      }
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'set') {
      const residentId = parseInt(String(body.resident_id), 10);
      const council: Council | null = body.council === 'board' || body.council === 'audit' ? body.council : null;
      if (!residentId) return NextResponse.json({ error: 'resident_id шаардлагатай' }, { status: 400 });

      const { data: r } = await supabaseAdmin
        .from('residents').select('id, sokh_id').eq('id', residentId).maybeSingle();
      if (!r || Number(r.sokh_id) !== a.sokhId) {
        return NextResponse.json({ error: 'Оршин суугч олдсонгүй' }, { status: 404 });
      }

      // Хасах
      if (!council) {
        await supabaseAdmin.from('board_members').delete().eq('sokh_id', a.sokhId).eq('resident_id', residentId);
        return NextResponse.json({ ok: true, council: null });
      }

      const res = await markResident(a.sokhId, residentId, council, { position: body.position ? String(body.position) : null });
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
      return NextResponse.json({ ok: true, council });
    }

    return NextResponse.json({ error: 'action буруу' }, { status: 400 });
  } catch (err) {
    console.error('[admin/council] unexpected', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Серверийн алдаа' }, { status: 500 });
  }
}
