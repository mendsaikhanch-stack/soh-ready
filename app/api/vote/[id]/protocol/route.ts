import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { getAuthRole } from '@/app/lib/session-token';
import { computeTally, finalizeIfNeeded } from '@/app/lib/board-server';
import { maskPhone } from '@/app/lib/vote-ticket';

// GET /api/vote/[id]/protocol?k=<result_token>
// Хэн юу гэж санал өгсөн бүрэн протокол. Эрх: result_token (нууц линк)
// эсвэл тухайн СӨХ-ны админ session.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const proposalId = parseInt(id, 10);
  if (!proposalId) return NextResponse.json({ error: 'Буруу ID' }, { status: 400 });

  const k = req.nextUrl.searchParams.get('k');

  const { data: p } = await supabaseAdmin
    .from('proposals')
    .select('*')
    .eq('id', proposalId)
    .single();
  if (!p) return NextResponse.json({ error: 'Санал асуулга олдсонгүй' }, { status: 404 });

  // --- Эрх шалгах ---
  let authorized = !!k && k === p.result_token;
  if (!authorized) {
    const auth = await getAuthRole();
    if (auth) {
      if (auth.role === 'superadmin') authorized = true;
      else if (p.sokh_id && auth.sokhId && parseInt(auth.sokhId, 10) === Number(p.sokh_id)) {
        authorized = true;
      }
    }
  }
  if (!authorized) return NextResponse.json({ error: 'Хандах эрхгүй' }, { status: 403 });

  // Статусыг шинэчлэх
  const status = await finalizeIfNeeded(p);

  const { data: voters } = await supabaseAdmin
    .from('proposal_voters')
    .select('*') // council багана миграцаас хамаарч байж/байхгүй байж болно
    .eq('proposal_id', proposalId)
    .order('full_name');

  const { data: votes } = await supabaseAdmin
    .from('proposal_votes')
    .select('phone_number, vote_value, comment, is_auto, voted_at')
    .eq('proposal_id', proposalId);

  const voteMap = new Map((votes || []).map((v) => [v.phone_number, v]));

  // Гишүүн бүрээр протокол мөр
  const rows = (voters || []).map((voter) => {
    const v = voteMap.get(voter.phone_number);
    return {
      full_name: voter.full_name,
      council: (voter.council as string | null) || null,
      phone: maskPhone(voter.phone_number),
      voted: !!v,
      vote_value: v?.vote_value || null,
      comment: v?.comment || null,
      is_auto: v?.is_auto || false, // дүрмийн дагуу автоматаар зөвшөөрсөнд тооцогдсон
      voted_at: v?.voted_at || null,
    };
  });

  const tally = await computeTally(proposalId, rows.length);

  // Протоколын толгой ба гарын үсэг: СӨХ-ийн нэр, хаяг, хурлыг зохион байгуулсан дарга
  let orgName: string | null = p.org_name || null;
  let orgAddress: string | null = null;
  if (p.sokh_id) {
    const { data: org } = await supabaseAdmin
      .from('sokh_organizations').select('name, address').eq('id', p.sokh_id).maybeSingle();
    orgName = (org?.name as string | null) || orgName;
    orgAddress = (org?.address as string | null) || null;
  }
  let organizer: string | null = (p.created_by_name as string | null) || null;
  const adminId = /^admin:(\d+)$/.exec(String(p.created_by || ''))?.[1];
  if (!organizer && adminId) {
    const { data: adm } = await supabaseAdmin
      .from('admin_users').select('display_name').eq('id', Number(adminId)).maybeSingle();
    const dn = String(adm?.display_name || '').trim();
    // «Админ», «admin» гэх мэт ерөнхий нэрийг хүний нэр гэж гаргахгүй
    if (dn && !/^(админ|admin|сөх|soh)$/i.test(dn)) organizer = dn;
  }

  return NextResponse.json({
    proposal: {
      id: p.id,
      title: p.title,
      description: p.description,
      budget_amount: p.budget_amount,
      status,
      kind: p.kind,
      org_name: orgName,
      org_address: orgAddress,
      organizer,
      pass_threshold_percentage: p.pass_threshold_percentage,
      auto_approve_on_timeout: p.auto_approve_on_timeout,
      created_at: p.created_at,
      expires_at: p.expires_at,
      finalized_at: p.finalized_at,
    },
    tally,
    rows,
  });
}
