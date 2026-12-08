import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAnyAuth } from '@/app/lib/session-token';
import { residentPwResetLimiter } from '@/app/lib/rate-limit';
import { findAuthUserIdByEmail } from '@/app/lib/auth-signins';
import { residentEmail } from '@/app/lib/resident-auth-link';

// Дарга оршин суугчийн нууц үгийг ТҮР нууц үг (= утасны дугаар) болгож сэргээнэ.
// Оршин суугч нэвтэрсний дараа "Миний мэдээлэл"-ээс өөрөө солино.
//
// Яагаад SMS/имэйл биш вэ: оршин суугчийн нэвтрэх бүртгэл нь <утас>@toot.app гэсэн
// дотоод хаягтай (жинхэнэ имэйл биш) тул имэйлээр сэргээх боломжгүй, SMS үйлчилгээ
// хараахан холбогдоогүй. Тиймээс сэргээлтийг дарга дамжуулж хийнэ.

interface ResidentRow {
  id: number;
  name: string | null;
  apartment: string | null;
  phone: string | null;
  sokh_id: number;
  auth_user_id: string | null;
}

export async function POST(request: Request) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0] ||
    request.headers.get('x-real-ip') ||
    'unknown';
  const rl = residentPwResetLimiter.check(ip);
  if (!rl.allowed) {
    return NextResponse.json({ error: `Хэт олон хүсэлт. ${rl.retryAfterSec}с хүлээнэ үү` }, { status: 429 });
  }

  const auth = await checkAnyAuth('admin', 'superadmin');
  if (!auth.valid) {
    return NextResponse.json({ error: 'Нэвтрээгүй байна' }, { status: 401 });
  }

  let residentId: number | null = null;
  try {
    const body = await request.json();
    residentId = typeof body.residentId === 'number' ? body.residentId : null;
  } catch {
    return NextResponse.json({ error: 'Хүсэлт буруу' }, { status: 400 });
  }
  if (!residentId) {
    return NextResponse.json({ error: 'residentId шаардлагатай (тоо)' }, { status: 400 });
  }

  const { data: resident } = await supabaseAdmin
    .from('residents')
    .select('id, name, apartment, phone, sokh_id, auth_user_id')
    .eq('id', residentId)
    .single<ResidentRow>();

  if (!resident) {
    return NextResponse.json({ error: 'Оршин суугч олдсонгүй' }, { status: 404 });
  }

  // Дарга зөвхөн ӨӨРИЙН СӨХ-ийн оршин суугчийг сэргээнэ (superadmin бүгдийг).
  if (auth.role === 'admin') {
    const callerSokhId = auth.sokhId ? parseInt(auth.sokhId, 10) : 0;
    if (!callerSokhId) {
      return NextResponse.json({ error: 'Session-д sokh_id байхгүй' }, { status: 403 });
    }
    if (Number(resident.sokh_id) !== callerSokhId) {
      return NextResponse.json({ error: 'Өөр СӨХ-ийн оршин суугч байна' }, { status: 403 });
    }
  }

  const phone = (resident.phone || '').trim();
  if (!/^\d{8}$/.test(phone)) {
    return NextResponse.json(
      { error: 'Утасны дугаар бүртгэгдээгүй тул сэргээх боломжгүй. Эхлээд утасны дугаарыг нь оруулна уу.' },
      { status: 400 },
    );
  }

  const email = residentEmail(phone);
  let authUserId = resident.auth_user_id;

  // Холбоотой бүртгэл энэ утасных биш бол (дарга утсыг сольсон) — ХУУЧИН бүртгэлийг шинэ дугаар руу
  // нэрлэж шилжүүлэхгүй: эзэн солигдсон бол тэр өөр хүний бүртгэл (ICTown 2-1-1603, 2026-12-08).
  // Шинэ дугаарын бүртгэлийг олж (эсвэл үүсгэж) мөрийг түүнд холбоно.
  if (authUserId) {
    const { data: linked } = await supabaseAdmin.auth.admin.getUserById(authUserId);
    if ((linked?.user?.email || '').toLowerCase() !== email) authUserId = null;
  }

  if (!authUserId) {
    authUserId = await findAuthUserIdByEmail(email);
    if (!authUserId) {
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password: phone,
        email_confirm: true,
        user_metadata: { name: resident.name, phone },
      });
      if (!created?.user?.id) {
        console.error('[residents/reset-password createUser]', createErr?.message);
        return NextResponse.json({ error: 'Нэвтрэх бүртгэл үүсгэж чадсангүй' }, { status: 500 });
      }
      authUserId = created.user.id;
    }
    const { error: linkErr } = await supabaseAdmin.from('residents').update({ auth_user_id: authUserId }).eq('id', resident.id);
    if (linkErr) {
      console.error('[residents/reset-password link]', linkErr.message);
      return NextResponse.json({ error: 'Нэвтрэх бүртгэлийг айлтай холбож чадсангүй' }, { status: 500 });
    }
  }

  // Хайлт нь user_metadata.phone-оор ч явдаг тул түүнийг заавал шинэчилнэ.
  // ban хийгдсэн бүртгэлийг дарга сэргээвэл нээнэ.
  const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
    password: phone,
    user_metadata: { name: resident.name, phone },
    ban_duration: 'none',
  });
  if (updErr) {
    console.error('[residents/reset-password updateUser]', updErr.message);
    return NextResponse.json({ error: 'Нууц үгийг сэргээж чадсангүй' }, { status: 500 });
  }

  console.log(`[reset-password] admin=${auth.userId} resident=${resident.id} sokh=${resident.sokh_id}`);

  return NextResponse.json({
    success: true,
    apartment: resident.apartment,
    phone,
    tempPassword: phone,
  });
}
