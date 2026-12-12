// /api/auth/register — «нэг тоотод нэг бүртгэл» (зөвхөн ICTown #2694).
// Жинхэнэ DB рүү ОГТ хандахгүй: fetch-ийг санах ой дахь хуурамч PostgREST/Auth-аар солино.
import '../scripts/lib/alias-register.mjs'; // route-ийн `@/…`, `next/server` импортыг тайлна
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://fake-supabase.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-key';

type Row = Record<string, unknown>;
let db: Record<string, Row[]> = {};
let authUsers: { id: string; email: string }[] = [];
let calls: { method: string; path: string }[] = [];
let nextId = 9000;

function seed() {
  nextId = 9000;
  calls = [];
  authUsers = [{ id: '00000000-0000-4000-8000-000000000001', email: '99110001@toot.app' }, { id: '00000000-0000-4000-8000-000000000002', email: '99110002@toot.app' }];
  const residents: Row[] = [];
  let id = 1;
  // ICTown: 1-1 ба 2-1 байр, тус бүр 101…112 тоот (ROSTER_MIN давна)
  for (const b of ['1-1', '2-1']) for (let u = 101; u <= 112; u++) {
    residents.push({ id: id++, sokh_id: 2694, building: b, apartment: String(u), phone: null, name: `${u} тоот`, auth_user_id: null, pending_claim: false });
  }
  // 1-1-804 эзэнтэй; 2-1-804 эзэнгүй
  residents.push({ id: id++, sokh_id: 2694, building: '1-1', apartment: '804', phone: '99110001', name: 'Эзэн', auth_user_id: '00000000-0000-4000-8000-000000000001', pending_claim: false });
  // 1-1-805: даргын жагсаалтын утас (77000805) нь нэвтрэх утаснаас (99110003) өөр
  authUsers.push({ id: '00000000-0000-4000-8000-000000000003', email: '99110003@toot.app' });
  residents.push({ id: id++, sokh_id: 2694, building: '1-1', apartment: '805', phone: '77000805', name: 'Эзэн 2', auth_user_id: '00000000-0000-4000-8000-000000000003', pending_claim: false });
  residents.push({ id: id++, sokh_id: 2694, building: '2-1', apartment: '804', phone: null, name: '804 тоот', auth_user_id: null, pending_claim: false });
  // Өөр СӨХ (#500): нэг байр, 1…12 тоот, 5 тоот эзэнтэй
  for (let u = 1; u <= 12; u++) {
    residents.push({ id: id++, sokh_id: 500, building: null, apartment: String(u), phone: u === 5 ? '99110002' : null, name: `${u} тоот`, auth_user_id: u === 5 ? '00000000-0000-4000-8000-000000000002' : null, pending_claim: false });
  }
  db = {
    residents,
    sokh_organizations: [{ id: 2694, phone: '95114666', name: 'АйСиТаун СӨХ', khoroo_id: 8, claim_status: 'active' }, { id: 500, phone: '70000000', name: 'Бусад', khoroo_id: 9, claim_status: 'active' }],
    khoroos: [{ id: 8 }, { id: 9 }],
    admin_users: [{ id: 1, sokh_id: 2694, status: 'active' }, { id: 2, sokh_id: 500, status: 'active' }],
  };
}

function matches(row: Row, params: URLSearchParams) {
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    const val = row[k];
    if (v.startsWith('eq.')) { if (String(val) !== v.slice(3)) return false; }
    else if (v === 'is.null') { if (val != null) return false; }
    else if (v === 'not.is.null') { if (val == null) return false; }
    else if (v.startsWith('in.')) { if (!v.slice(4, -1).split(',').includes(String(val))) return false; }
  }
  return true;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input));
  const method = (init?.method || req?.method || 'GET').toUpperCase();
  const headers = new Headers(init?.headers || req?.headers);
  const bodyText = init?.body != null ? String(init.body) : req ? await req.text() : '';
  assert.equal(url.host, 'fake-supabase.invalid', `гадагш хүсэлт гарах ёсгүй: ${url}`);
  calls.push({ method, path: url.pathname });

  if (url.pathname.startsWith('/auth/v1/admin/users')) {
    if (method === 'POST') {
      const b = JSON.parse(bodyText);
      if (authUsers.some(u => u.email === b.email)) return json({ code: 422, error_code: 'email_exists', msg: 'A user with this email address has already been registered' }, 422);
      const u = { id: `11111111-0000-4000-8000-00000000${nextId++}`, email: b.email };
      authUsers.push(u);
      return json(u);
    }
    const uid = url.pathname.split('/admin/users/')[1];
    if (method === 'GET' && uid) { const u = authUsers.find(x => x.id === uid); return u ? json(u) : json({ msg: 'not found' }, 404); }
    if (method === 'GET') return json({ users: authUsers, aud: 'authenticated' });
    if (method === 'DELETE' && uid) { authUsers = authUsers.filter(x => x.id !== uid); return json({}); }
    return json({});
  }

  const table = url.pathname.replace('/rest/v1/', '');
  const rows = (db[table] ||= []);
  const single = (headers.get('accept') || '').includes('vnd.pgrst.object');
  const out = (list: Row[]) => single
    ? (list.length === 1 ? json(list[0]) : json({ code: 'PGRST116', message: 'no rows' }, 406))
    : json(list);

  if (method === 'GET') {
    let list = rows.filter(r => matches(r, url.searchParams));
    const limit = url.searchParams.get('limit');
    if (limit) list = list.slice(0, Number(limit));
    return out(list);
  }
  if (method === 'POST') {
    const b = JSON.parse(bodyText);
    const added = (Array.isArray(b) ? b : [b]).map((r: Row) => ({ id: nextId++, ...r }));
    rows.push(...added);
    return out(added);
  }
  if (method === 'PATCH') {
    if (table === 'residents' && onClaim) { onClaim(); onClaim = null; }
    const hit = rows.filter(r => matches(r, url.searchParams));
    hit.forEach(r => Object.assign(r, JSON.parse(bodyText)));
    return out(hit);
  }
  if (method === 'DELETE') {
    const hit = rows.filter(r => matches(r, url.searchParams));
    db[table] = rows.filter(r => !hit.includes(r));
    return out(hit);
  }
  return json([]);
}) as typeof fetch;

let POST: (req: import('next/server').NextRequest) => Promise<Response>;
let NextRequest: typeof import('next/server').NextRequest;
let ipSeq = 1;

before(async () => {
  ({ NextRequest } = await import('next/server'));
  ({ POST } = await import('../app/api/auth/register/route.ts'));
});

async function register(body: Row, prep?: () => void) {
  seed();
  prep?.();
  const req = new NextRequest('http://localhost/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ipSeq++}` },
    body: JSON.stringify({ name: 'Шинэ хүн', password: 'secret-123', ...body }),
  });
  const res = await POST(req);
  return { status: res.status, body: await res.json() as Row };
}
// Бичилт = GET биш бүх хүсэлт (auth-ийн GET нь зөвхөн уншилт)
const writes = () => calls.filter(c => c.method !== 'GET');
let onClaim: (() => void) | null = null;

test('ICTown: эзэнтэй тоот → 409 unit_occupied, СӨХ-ийн утастай, ямар ч бичилтгүй', async () => {
  const r = await register({ phone: '88001122', unit: '804', building: '1-1', sokh_id: 2694 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'unit_occupied');
  assert.equal(r.body.sokh_phone, '95114666');
  assert.match(String(r.body.error), /СӨХ-өөсөө лавлана уу: 95114666/);
  assert.deepEqual(writes(), [], 'auth хэрэглэгч, residents мөр үүсэх ёсгүй');
  assert.equal(db.residents.length, 39, 'мөрийн тоо хэвээр');
  assert.equal(db.residents.filter(x => x.pending_claim).length, 0);
  assert.equal(authUsers.length, 3);
});

test('ICTown: тоотыг өөрөөр бичсэн ч («0804», «804 тоот», «1-1 байр») хаагдана', async () => {
  for (const [unit, building] of [['0804', '1-1'], ['804 тоот', '1-1'], ['804', '1-1 байр'], [' 804 ', '1—1']]) {
    const r = await register({ phone: '88001123', unit, building, sokh_id: 2694 });
    assert.equal(r.body.code, 'unit_occupied', `${building} / ${unit}`);
    assert.deepEqual(writes(), []);
  }
});

test('ICTown: өөр байрны ижил дугаартай эзэнгүй тоот → бүртгэгдэж, байгаа мөрд холбогдоно', async () => {
  const r = await register({ phone: '88001124', unit: '804', building: '2-1', sokh_id: 2694 });
  assert.equal(r.status, 200);
  assert.equal(r.body.linkedToExisting, true);
  assert.equal(r.body.pendingApproval, false);
  const row = db.residents.find(x => x.sokh_id === 2694 && x.building === '2-1' && x.apartment === '804')!;
  assert.ok(String(row.auth_user_id).startsWith('11111111-'));
  assert.equal(db.residents.filter(x => x.sokh_id === 2694).length, 27, 'шинэ мөр нэмэгдэх ёсгүй');
  // эзэнтэй 1-1-804 хөндөгдөөгүй
  assert.equal(db.residents.find(x => x.building === '1-1' && x.apartment === '804')!.auth_user_id, '00000000-0000-4000-8000-000000000001');
});

test('ICTown: бүртгэлд байхгүй тоот → unit_not_found (хуучин хэвээр)', async () => {
  const r = await register({ phone: '88001125', unit: '9999', building: '1-1', sokh_id: 2694 });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'unit_not_found');
  assert.deepEqual(writes(), []);
});

test('ICTown: тоотын эзэн өөрийн утсаар дахин бүртгүүлбэл «утас бүртгэлтэй» хариу, мөр үүсэхгүй', async () => {
  const r = await register({ phone: '99110001', unit: '804', building: '1-1', sokh_id: 2694 });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Энэ утасны дугаар бүртгэлтэй байна');
  assert.equal(db.residents.filter(x => x.sokh_id === 2694).length, 27);
  assert.equal(authUsers.length, 3);
});

test('Бусад СӨХ: эзэнтэй тоот → хуучин урсгал (хүлээгдэж буй мөр үүснэ), хаагдахгүй', async () => {
  const r = await register({ phone: '88001126', unit: '5', sokh_id: 500 });
  assert.equal(r.status, 200);
  assert.equal(r.body.pendingApproval, true);
  const pend = db.residents.filter(x => x.sokh_id === 500 && x.pending_claim);
  assert.equal(pend.length, 1);
  assert.equal(pend[0].apartment, '5');
});

test('ICTown: эзэнтэй тоотын ЖАГСААЛТЫН утсаар (нэвтрэх утас биш) бүртгүүлэхэд ч хаагдана', async () => {
  const r = await register({ phone: '77000805', unit: '805', building: '1-1', sokh_id: 2694 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'unit_occupied');
  assert.deepEqual(writes(), []);
  assert.equal(db.residents.filter(x => x.pending_claim).length, 0);
});

test('ICTown: тоотын эзэн өөрийн НЭВТРЭХ утсаар (жагсаалтынхаас өөр) → «утас бүртгэлтэй»', async () => {
  const r = await register({ phone: '99110003', unit: '805', building: '1-1', sokh_id: 2694 });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Энэ утасны дугаар бүртгэлтэй байна');
  assert.equal(db.residents.length, 39);
});

test('ICTown: СӨХ-ийг нэрээр нь бичиж шалгалтыг тойрох боломжгүй', async () => {
  const r = await register({ phone: '88001127', unit: '804', building: '1-1', sokh_name: 'айситаун сөх', khoroo_id: 8 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'sokh_exists_in_khoroo');
  assert.deepEqual(writes(), []);
});

test('ICTown: зэрэг бүртгүүлсэн хоёр дахь хүн — хүлээгдэж буй мөр үүсэхгүй, нэвтрэх бүртгэл буцаагдана', async () => {
  const r = await register({ phone: '88001128', unit: '804', building: '2-1', sokh_id: 2694 }, () => {
    onClaim = () => { db.residents.find(x => x.building === '2-1' && x.apartment === '804')!.auth_user_id = '00000000-0000-4000-8000-000000000004'; };
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'unit_occupied');
  assert.match(String(r.body.error), /95114666/);
  assert.equal(db.residents.length, 39);
  assert.equal(db.residents.filter(x => x.pending_claim).length, 0);
  assert.equal(authUsers.some(u => u.email === '88001128@toot.app'), false, 'дөнгөж үүссэн нэвтрэх бүртгэл устсан байх');
  assert.equal(db.residents.find(x => x.building === '2-1' && x.apartment === '804')!.auth_user_id, '00000000-0000-4000-8000-000000000004');
});
