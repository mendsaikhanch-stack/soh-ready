import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { checkAuth, getAuthRole, type AuthRole } from '@/app/lib/session-token';
import { adminDbLimiter } from '@/app/lib/rate-limit';
import { DEMO_READONLY_MESSAGE } from '@/app/lib/demo-admin';

// Role тус бүрд зөвшөөрөгдсөн хүснэгтүүд
type Role = AuthRole;

const ROLE_TABLES: Record<Role, Set<string>> = {
  superadmin: new Set([
    // Superadmin бүх хүснэгтэд хандах эрхтэй
    'sokh_organizations', 'residents', 'payments', 'announcements',
    'maintenance_requests', 'complaints', 'parking_vehicles', 'parking_events',
    'blocking_reports', 'guest_vehicles', 'gate_settings', 'gate_events', 'elevator_calls',
    'utility_usage', 'chat_messages', 'polls', 'poll_votes', 'packages',
    'staff', 'emergency_alerts', 'bookings', 'bookable_spaces', 'shops',
    'vending_machines', 'elevator_maintenance', 'cctv_cameras', 'cctv_ai_alerts',
    'cctv_requests', 'marketplace_listings', 'content_reports', 'scheduled_notifications',
    'push_subscriptions', 'visitor_passes', 'org_features', 'points_ledger',
    'resident_points', 'finance_entries', 'budget_categories', 'error_logs',
    'invoices', 'budget_items', 'budget_plans', 'reserve_fund',
    'platform_plans', 'sokh_subscriptions', 'platform_invoices',
    'platform_bank_accounts', 'platform_transactions', 'sokh_tiers',
    'ebarimt_configs', 'sokh_bank_accounts', 'payment_notices',
    'proposals', 'proposal_voters', 'proposal_votes', 'board_members',
    'debt_agreements', 'maintenance_works', 'payables', 'payroll_entries',
    'staff_salaries',
    // mng-ctrl/*-revenue — ОСНАА, цахилгааны нэхэмжлэх
    'utility_bills',
  ]),
  admin: new Set([
    // Admin өөрийн СӨХ-д холбогдох хүснэгтүүд
    'sokh_organizations', 'residents', 'payments', 'announcements',
    'maintenance_requests', 'complaints', 'parking_vehicles', 'parking_events',
    'blocking_reports', 'guest_vehicles', 'gate_settings', 'gate_events', 'elevator_calls',
    'utility_usage', 'chat_messages', 'polls', 'poll_votes', 'packages',
    'staff', 'emergency_alerts', 'bookings', 'bookable_spaces', 'shops',
    'vending_machines', 'elevator_maintenance', 'cctv_cameras', 'cctv_ai_alerts',
    'cctv_requests', 'marketplace_listings', 'content_reports', 'scheduled_notifications',
    'push_subscriptions', 'visitor_passes', 'org_features', 'points_ledger',
    'resident_points', 'finance_entries', 'budget_categories',
    // Санхүү — бүгд sokh_id-тэй тул enforceTenantScope-ийн ерөнхий зам хамгаална
    'invoices', 'budget_items', 'budget_plans', 'reserve_fund',
    'proposals', 'proposal_voters', 'proposal_votes', 'board_members',
    // Хураамж хүлээн авах данс + "Би шилжүүлсэн" мэдэгдэл (tenant scope)
    'sokh_bank_accounts', 'payment_notices',
    // Өр барагдуулах гэрээ — sokh_id-тэй тул ерөнхий tenant scope хамгаална
    'debt_agreements',
    // Хийсэн засварын тайлан — sokh_id-тэй тул ерөнхий tenant scope хамгаална
    'maintenance_works',
    // Өглөг (СӨХ хэнд өртэй) — sokh_id-тэй тул ерөнхий tenant scope хамгаална
    'payables',
    // Цалингийн тооцоо — хувийн мэдээлэл, sokh_id-тэй тул tenant scope хамгаална
    'payroll_entries', 'staff_salaries',
  ]),
  // ОСНАА, байцаагч — session-ийн нэг СӨХ-ээр хязгаарлагдана (enforceTenantScope)
  osnaa: new Set([
    'sokh_organizations', 'residents', 'utility_usage', 'payments', 'announcements',
    'utility_bills', 'meter_readings', 'utility_tariffs',
  ]),
  inspector: new Set([
    'sokh_organizations', 'residents', 'utility_usage', 'meter_readings',
    'inspections', 'inspection_readings', 'inspection_violations', 'inspection_acts',
    'inspector_assignments',
  ]),
};

const INSPECTOR_WRITE_TABLES = new Set([
  'utility_usage', 'meter_readings',
  'inspections', 'inspection_readings', 'inspection_violations',
]);

const BLOCKED_COLUMNS = new Set(['password', 'password_hash', 'secret', 'token']);

// Зөвхөн superadmin-д зөвшөөрөгдсөн хүснэгтүүд (платформын төвшний)
const PLATFORM_ONLY_TABLES = new Set([
  'platform_plans', 'platform_bank_accounts', 'sokh_tiers', 'ebarimt_configs',
  'error_logs', 'audit_logs',
]);

// resident_id-аар хязгаарлагддаг хүснэгтүүд (sokh_id шууд байхгүй)
const VIA_RESIDENT_TABLES = new Set(['payments', 'poll_votes']);

// inspection_id → inspections.sokh_id-аар хязгаарлагддаг хүснэгтүүд
const VIA_INSPECTION_TABLES = new Set(['inspection_readings', 'inspection_violations', 'inspection_acts']);

// "Хэн үүсгэсэн" талбарыг сешнээс тамгалдаг хүснэгтүүд.
// Клиентээс ирсэн created_by_admin_id-г үл тоомсорлоно — эс бөгөөс нэг СӨХ-ийн
// дарга нөгөө даргынхаа нэрээр гэрээ бичиж, хариуцлагаас мултарч чадна.
const STAMP_ADMIN_TABLES = new Set(['debt_agreements']);

type EnforceResult =
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; error: string; status: number };

/**
 * Олон-түрээслэгчийн (multi-tenant) хязгаарлалтыг тулгах:
 * - superadmin → бүх юу нь
 * - бусад role → зөвхөн өөрийн sokh_id дотор уншиж/бичих боломжтой
 * Ямар ч cross-tenant хүсэлтийг 403-аар буцаана.
 */
async function enforceTenantScope(
  table: string,
  action: string,
  paramsIn: Record<string, unknown> | undefined,
  authRole: AuthRole,
  authSokhIdRaw: string | undefined,
): Promise<EnforceResult> {
  const params: Record<string, unknown> = { ...(paramsIn || {}) };

  if (authRole === 'superadmin') return { ok: true, params };

  if (PLATFORM_ONLY_TABLES.has(table)) {
    return { ok: false, error: 'Зөвхөн superadmin', status: 403 };
  }

  const sokhId = authSokhIdRaw ? parseInt(authSokhIdRaw, 10) : 0;
  if (!sokhId) return { ok: false, error: 'Session-д sokh_id байхгүй', status: 403 };

  // sokh_organizations: id-ээр scope
  if (table === 'sokh_organizations') {
    if (action === 'insert' || action === 'upsert' || action === 'delete') {
      return { ok: false, error: 'sokh_organizations-г бүтээх/устгах эрхгүй', status: 403 };
    }
    const eq = { ...((params.eq as Record<string, unknown>) || {}) };
    if (eq.id !== undefined && Number(eq.id) !== sokhId) {
      return { ok: false, error: 'Cross-tenant access denied', status: 403 };
    }
    eq.id = sokhId;
    params.eq = eq;
    return { ok: true, params };
  }

  // payments / poll_votes: resident_id-ээр шалгах
  if (VIA_RESIDENT_TABLES.has(table)) {
    const residentIds: number[] = [];
    if (action === 'select' || action === 'update' || action === 'delete') {
      const eqResident = (params.eq as Record<string, unknown> | undefined)?.resident_id;
      const inResident = (params.in as Record<string, unknown[]> | undefined)?.resident_id;
      if (eqResident !== undefined) residentIds.push(Number(eqResident));
      if (Array.isArray(inResident)) for (const v of inResident) residentIds.push(Number(v));
      if (residentIds.length === 0) {
        return { ok: false, error: 'resident_id шаардлагатай', status: 400 };
      }
      // Update нь мөрийг өөр (СӨХ-ийн) оршин суугч руу шилжүүлж болохгүй
      const updResident = action === 'update'
        ? (params.data as Record<string, unknown> | undefined)?.resident_id
        : undefined;
      if (updResident !== undefined) residentIds.push(Number(updResident));
    } else {
      // insert/upsert
      const dataIn = params.data as Record<string, unknown> | Record<string, unknown>[] | undefined;
      const dataArr = Array.isArray(dataIn) ? dataIn : dataIn ? [dataIn] : [];
      if (dataArr.length === 0) return { ok: false, error: 'data шаардлагатай', status: 400 };
      for (const d of dataArr) {
        if (!d || d.resident_id === undefined) {
          return { ok: false, error: 'resident_id шаардлагатай', status: 400 };
        }
        // upsert нь id (PK)-ээр давхцвал ӨӨР СӨХ-ийн мөрийг дарж бичнэ — id-тай upsert хориглоно
        if (action === 'upsert' && d.id !== undefined) {
          return { ok: false, error: 'id-тай upsert хориглосон — update ашиглана уу', status: 403 };
        }
        residentIds.push(Number(d.resident_id));
      }
    }
    const { data: rows } = await supabaseAdmin
      .from('residents')
      .select('id, sokh_id')
      .in('id', residentIds);
    const found = new Set((rows || []).map(r => Number(r.id)));
    for (const id of residentIds) {
      if (!found.has(id)) return { ok: false, error: 'Resident олдсонгүй', status: 404 };
    }
    for (const r of rows || []) {
      if (Number(r.sokh_id) !== sokhId) {
        return { ok: false, error: 'Cross-tenant resident access denied', status: 403 };
      }
    }
    return { ok: true, params };
  }

  // inspection_*: inspection_id-аар (эсвэл id-аар мөрийг олж) шалгах
  if (VIA_INSPECTION_TABLES.has(table)) {
    const inspectionIds: number[] = [];
    const eq = params.eq as Record<string, unknown> | undefined;
    const inn = params.in as Record<string, unknown[]> | undefined;
    if (action === 'select' || action === 'update' || action === 'delete') {
      if (eq?.inspection_id !== undefined) inspectionIds.push(Number(eq.inspection_id));
      if (Array.isArray(inn?.inspection_id)) for (const v of inn.inspection_id) inspectionIds.push(Number(v));
      if (inspectionIds.length === 0 && eq?.id !== undefined) {
        // Жнь: зөрчлийг id-аар нь шинэчлэх — мөрийн inspection_id-г уншина
        const { data: row } = await supabaseAdmin.from(table).select('inspection_id').eq('id', eq.id as string | number).maybeSingle();
        if (!row) return { ok: false, error: 'Мөр олдсонгүй', status: 404 };
        inspectionIds.push(Number(row.inspection_id));
      }
      if (inspectionIds.length === 0) {
        return { ok: false, error: 'inspection_id шаардлагатай', status: 400 };
      }
    } else {
      const dataIn = params.data as Record<string, unknown> | Record<string, unknown>[] | undefined;
      const dataArr = Array.isArray(dataIn) ? dataIn : dataIn ? [dataIn] : [];
      if (dataArr.length === 0) return { ok: false, error: 'data шаардлагатай', status: 400 };
      for (const d of dataArr) {
        if (!d || d.inspection_id === undefined) {
          return { ok: false, error: 'inspection_id шаардлагатай', status: 400 };
        }
        if (action === 'upsert' && d.id !== undefined) {
          return { ok: false, error: 'id-тай upsert хориглосон — update ашиглана уу', status: 403 };
        }
        inspectionIds.push(Number(d.inspection_id));
      }
    }
    // [0] гэх мэт «хоосон» шүүлтүүрийг (байхгүй id) зөвшөөрнө — үр дүн хоосон
    const ids = [...new Set(inspectionIds)].filter(id => id > 0);
    if (ids.length > 0) {
      const { data: rows } = await supabaseAdmin.from('inspections').select('id, sokh_id').in('id', ids);
      for (const r of rows || []) {
        if (Number(r.sokh_id) !== sokhId) {
          return { ok: false, error: 'Cross-tenant inspection access denied', status: 403 };
        }
      }
      // Эзэнгүй (inspections-д байхгүй) id-ийн мөрийг ч харуулахгүй
      if ((rows || []).length !== ids.length) {
        return { ok: false, error: 'Үзлэг олдсонгүй', status: 404 };
      }
    }
    if (action === 'update' && params.data && Object.prototype.hasOwnProperty.call(params.data, 'inspection_id')) {
      return { ok: false, error: 'inspection_id-г өөрчлөх боломжгүй', status: 403 };
    }
    return { ok: true, params };
  }

  // Үлдсэн бүх хүснэгтэд sokh_id шаардах
  if (action === 'select' || action === 'update' || action === 'delete') {
    const eq = { ...((params.eq as Record<string, unknown>) || {}) };
    if (eq.sokh_id !== undefined && Number(eq.sokh_id) !== sokhId) {
      return { ok: false, error: 'Cross-tenant access denied', status: 403 };
    }
    eq.sokh_id = sokhId;
    params.eq = eq;
  } else if (action === 'insert' || action === 'upsert') {
    const dataIn = params.data as Record<string, unknown> | Record<string, unknown>[] | undefined;
    const dataArr = Array.isArray(dataIn) ? dataIn : dataIn ? [dataIn] : [];
    if (dataArr.length === 0) return { ok: false, error: 'data шаардлагатай', status: 400 };
    const validated: Record<string, unknown>[] = [];
    for (const d of dataArr) {
      if (!d) continue;
      if (d.sokh_id !== undefined && Number(d.sokh_id) !== sokhId) {
        return { ok: false, error: 'Cross-tenant insert denied', status: 403 };
      }
      validated.push({ ...d, sokh_id: sokhId });
    }
    // upsert нь PK (id)-ээр давхцвал байгаа мөрийг дарж, sokh_id-г манайх болгоно.
    // Тиймээс id-тай мөр бүр аль хэдийн энэ СӨХ-ийнх (эсвэл огт байхгүй) байх ёстой.
    if (action === 'upsert') {
      const ids = [...new Set(validated.map(d => d.id).filter(id => id !== undefined && id !== null))];
      if (ids.length > 0) {
        const { data: existing, error: existErr } = await supabaseAdmin
          .from(table)
          .select('id, sokh_id')
          .in('id', ids as (string | number)[]);
        if (existErr) return { ok: false, error: 'Мөрийн эзэмшлийг шалгаж чадсангүй', status: 400 };
        if ((existing || []).some(r => Number(r.sokh_id) !== sokhId)) {
          return { ok: false, error: 'Cross-tenant upsert denied', status: 403 };
        }
      }
    }
    params.data = Array.isArray(dataIn) ? validated : validated[0];
  }

  // Update үед sokh_id-г өөрчлөх оролдлогыг хорих
  if (action === 'update') {
    const updateData = params.data as Record<string, unknown> | undefined;
    if (updateData && Object.prototype.hasOwnProperty.call(updateData, 'sokh_id')) {
      if (Number(updateData.sokh_id) !== sokhId) {
        return { ok: false, error: 'sokh_id-г өөрчлөх боломжгүй', status: 403 };
      }
    }
  }

  return { ok: true, params };
}

// Admin DB proxy — service_role key ашиглан зөвшөөрөгдсөн хүснэгт дээр DB операц хийнэ
export async function POST(request: NextRequest) {
  // /admin панелаас ирсэн бол superadmin cookie байсан ч admin сешний СӨХ-өөр
  // хязгаарлана (app/lib/admin-db.ts). Энэ толгой нь эрхийг зөвхөн НАРИЙСГАНА.
  let auth: Awaited<ReturnType<typeof getAuthRole>>;
  if (request.headers.get('x-admin-scope') === 'admin') {
    const a = await checkAuth('admin');
    auth = a.valid ? { role: 'admin', userId: a.userId, sokhId: a.sokhId, demo: a.demo } : null;
  } else {
    auth = await getAuthRole();
  }
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Хязгаарлалтыг нэвтэрсэн хэрэглэгч + IP-ээр түлхүүрлэнэ. Зөвхөн IP-ээр
  // тоолдог байсан тул нэг СӨХ-ийн дарга компьютер, утас 2-3 төхөөрөмжөөр
  // зэрэг ажиллахад квот дуусч, хуудас хоосон гарч, товч дарахад юу ч
  // болохгүй байв.
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0] || request.headers.get('x-real-ip') || 'unknown';
  const rl = adminDbLimiter.check(`${auth.role}:${auth.userId || '0'}:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: `Хэт олон хүсэлт. ${rl.retryAfterSec}с хүлээнэ үү` }, { status: 429 });
  }

  try {
    const body = await request.json();
    const { table, action, params: rawParams } = body;

    if (!table || !action) {
      return NextResponse.json({ error: 'table and action required' }, { status: 400 });
    }

    const role = auth.role;
    const allowedTables = ROLE_TABLES[role];
    if (!allowedTables.has(table)) {
      return NextResponse.json({ error: 'Table not allowed for your role' }, { status: 403 });
    }

    if (role === 'inspector' && action !== 'select' && !INSPECTOR_WRITE_TABLES.has(table)) {
      return NextResponse.json({ error: 'Write access denied for your role' }, { status: 403 });
    }

    // Танилцуулгын демо админ — зөвхөн харах. Энэ proxy нь уншихдаа ч POST
    // хэрэглэдэг тул middleware-ийн метод дээрх шалгалт энд тохирохгүй;
    // хориглох эсэхийг `action`-оор шийднэ.
    if (auth.demo && action !== 'select') {
      return NextResponse.json({ error: DEMO_READONLY_MESSAGE }, { status: 403 });
    }

    // Multi-tenant enforcement
    const enforced = await enforceTenantScope(table, action, rawParams, role, auth.sokhId);
    if (!enforced.ok) {
      return NextResponse.json({ error: enforced.error }, { status: enforced.status });
    }
    const params = enforced.params;

    // Үүсгэгчийг сешнээс тамгалах (sokh_id-тэй ижил зарчим)
    if ((action === 'insert' || action === 'upsert') && STAMP_ADMIN_TABLES.has(table)) {
      const adminId = auth.userId ? parseInt(auth.userId, 10) : 0;
      if (adminId) {
        const d = params.data as Record<string, unknown> | Record<string, unknown>[] | undefined;
        if (Array.isArray(d)) {
          params.data = d.map(x => ({ ...x, created_by_admin_id: adminId }));
        } else if (d) {
          params.data = { ...d, created_by_admin_id: adminId };
        }
      }
    }

    let query;

    switch (action) {
      case 'select': {
        const selectStr: string = (params?.select as string) || '*';
        if (selectStr !== '*') {
          const cols = selectStr.split(',').map((c: string) => c.trim().split('(')[0].trim());
          if (cols.some((c: string) => BLOCKED_COLUMNS.has(c))) {
            return NextResponse.json({ error: 'Access to sensitive columns denied' }, { status: 403 });
          }
        }

        if (params?.count) {
          // Count хүсэлтэд бүх eq/in filter мөн хэрэгжинэ
          query = supabaseAdmin.from(table).select(selectStr, { count: 'exact', head: true });
        } else {
          query = supabaseAdmin.from(table).select(selectStr);
        }

        if (params?.eq) {
          for (const [key, value] of Object.entries(params.eq as Record<string, unknown>)) {
            query = query.eq(key, value);
          }
        }
        if (params?.in) {
          for (const [key, value] of Object.entries(params.in as Record<string, unknown[]>)) {
            query = query.in(key, value);
          }
        }
        if (params?.not) {
          for (const [key, value] of Object.entries(params.not as Record<string, unknown>)) {
            query = query.not(key, 'is', value);
          }
        }
        if (params?.gte) {
          for (const [key, value] of Object.entries(params.gte as Record<string, unknown>)) {
            query = query.gte(key, value);
          }
        }
        if (params?.lte) {
          for (const [key, value] of Object.entries(params.lte as Record<string, unknown>)) {
            query = query.lte(key, value);
          }
        }
        if (!params?.count) {
          if (params?.order) {
            // Хуучин клиент нэг object, шинэ нь массив илгээнэ
            type Ord = { column: string; ascending?: boolean };
            const ords = (Array.isArray(params.order) ? params.order : [params.order]) as Ord[];
            for (const ord of ords) {
              query = query.order(ord.column, { ascending: ord.ascending ?? false });
            }
          }
          if (params?.limit) {
            query = query.limit(params.limit as number);
          }
          if (Array.isArray(params?.range) && params.range.length === 2) {
            const [from, to] = (params.range as unknown[]).map(Number);
            if (Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= from && to - from < 1000) {
              query = query.range(from, to);
            }
          }
          if (params?.single) {
            query = query.single();
          }
        }
        break;
      }
      case 'insert': {
        // .select() — үүссэн мөрийг буцаана. Шинээр үүсгэсэн бичлэгийн id
        // хэрэгтэй тохиолдол бий (жнь: ажилтан үүсгээд цалингийн мөр холбох).
        query = supabaseAdmin.from(table).insert(params.data as Record<string, unknown> | Record<string, unknown>[]).select();
        break;
      }
      case 'upsert': {
        query = supabaseAdmin.from(table).upsert(params.data as Record<string, unknown> | Record<string, unknown>[]).select();
        break;
      }
      case 'update': {
        query = supabaseAdmin.from(table).update(params.data as Record<string, unknown>);
        if (params?.eq) {
          for (const [key, value] of Object.entries(params.eq as Record<string, unknown>)) {
            query = query.eq(key, value);
          }
        }
        break;
      }
      case 'delete': {
        query = supabaseAdmin.from(table).delete();
        if (params?.eq) {
          for (const [key, value] of Object.entries(params.eq as Record<string, unknown>)) {
            query = query.eq(key, value);
          }
        }
        break;
      }
      default:
        return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    const { data, error, count } = await query;

    if (error) {
      console.error('[admin/db]', table, action, error.message);
      return NextResponse.json({ error: 'Database operation failed' }, { status: 500 });
    }

    if (action !== 'select') {
      // «Хэн, хэзээ, юуг» бүртгэл. Алдааг залгина — бүртгэл унасан ч
      // үндсэн үйлдэл амжилттай болсон тул хэрэглэгчид алдаа буцаахгүй.
      // ⚠️ Хүснэгт байхгүй үед ЧИМЭЭГҮЙ алдаж байсныг 2026-09-06-нд илрүүлэв
      //    (supabase-audit-logs-migration.sql). Тиймээс одоо консолд бичнэ.
      Promise.resolve(
        supabaseAdmin.from('audit_logs').insert({
          user_id: auth.userId ? parseInt(auth.userId) : null,
          role,
          sokh_id: auth.sokhId ? parseInt(auth.sokhId) : null,
          action,
          table_name: table,
          details: params?.eq || params?.data ? JSON.stringify(params.eq || params.data).slice(0, 1000) : null,
          ip: request.headers.get('x-forwarded-for')?.slice(0, 100) || null,
          user_agent: request.headers.get('user-agent')?.slice(0, 500) || null,
        })
      ).then(({ error: auditErr }) => {
        if (auditErr) console.error('[admin/db] audit_logs:', auditErr.message);
      }).catch((e) => console.error('[admin/db] audit_logs:', e));
    }

    return NextResponse.json({ data, count });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'unknown error';
    console.error('[admin/db] unexpected:', message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
