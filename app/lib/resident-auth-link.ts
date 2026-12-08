import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { findAuthUserIdByEmail } from '@/app/lib/auth-signins';

// Айлын мөрийн утас ↔ нэвтрэх бүртгэл (`<утас>@toot.app`)-ийг нийцүүлнэ.
//
// Яагаад: дарга айлын утсыг солиход `residents.auth_user_id` ХУУЧИН хүний бүртгэл дээр үлддэг байв.
// 2026-12-08-ны тохиолдол: мөрийн нэр, утсыг шинэ эзнийх болгосон ч өмнөх хүний бүртгэлтэй
// холбоотой хэвээр, шинэ эзний өөрийн бүртгэл ямар ч айлгүй тул нэвтэрсэн ч айл, нэхэмжлэх нь
// харагдахгүй байв.
//
// Дүрэм (хуучин бүртгэлийг ХЭЗЭЭ Ч шинэ дугаар руу нэрлэж шилжүүлэхгүй — эзэн солигдсон бол тэр
// өөр хүний бүртгэл):
//   • шинэ дугаарын бүртгэл байгаа → мөрийг түүнд холбоно (нууц үг нь хэвээр).
//   • байхгүй → хуучин холбоог салгана. Тэр хүн апп-аас тоотоо сонгож бүртгүүлэхэд сул мөрийг
//     автоматаар эзэмшинэ (/api/auth/register), эсвэл дарга «Нууц үг сэргээх»-ээр үүсгэж өгнө.

export const residentEmail = (phone: string) => `${phone}@toot.app`;
export const validPhone = (p: string | null | undefined) => /^\d{8}$/.test((p || '').trim());

export type RelinkResult = {
  status: 'unchanged' | 'linked' | 'unlinked' | 'no_phone';
  authUserId: string | null;
  /** Шинэ бүртгэл өөр айлын мөртэй ч холбоотой (нэг хүн хоёр тоот, эсвэл давхар мөр) */
  otherResidentIds: number[];
};

export async function relinkResidentToPhone(resident: {
  id: number; phone: string | null; auth_user_id: string | null;
}): Promise<RelinkResult> {
  const phone = (resident.phone || '').trim();
  if (!validPhone(phone)) return { status: 'no_phone', authUserId: resident.auth_user_id, otherResidentIds: [] };
  const email = residentEmail(phone);

  if (resident.auth_user_id) {
    const { data } = await supabaseAdmin.auth.admin.getUserById(resident.auth_user_id);
    if ((data?.user?.email || '').toLowerCase() === email) {
      return { status: 'unchanged', authUserId: resident.auth_user_id, otherResidentIds: [] };
    }
  }

  const found = await findAuthUserIdByEmail(email);
  if (found) {
    const { error } = await supabaseAdmin.from('residents').update({ auth_user_id: found }).eq('id', resident.id);
    if (error) throw new Error(error.message);
    const { data: others } = await supabaseAdmin.from('residents').select('id')
      .eq('auth_user_id', found).neq('id', resident.id);
    return { status: 'linked', authUserId: found, otherResidentIds: ((others || []) as { id: number }[]).map(o => o.id) };
  }

  if (resident.auth_user_id) {
    const { error } = await supabaseAdmin.from('residents').update({ auth_user_id: null }).eq('id', resident.id);
    if (error) throw new Error(error.message);
    return { status: 'unlinked', authUserId: null, otherResidentIds: [] };
  }
  return { status: 'unchanged', authUserId: null, otherResidentIds: [] };
}
