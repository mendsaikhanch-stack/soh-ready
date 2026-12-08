'use client';

import { useState, useEffect, useRef } from 'react';
import { adminFrom } from '@/app/lib/admin-db';
import { getAdminSokhId } from '@/app/lib/admin-config';
import Field from '@/app/components/Field';
import CreateDebtAgreementModal from '@/app/components/admin/CreateDebtAgreementModal';
import { fetchAppUsage, fmtDate, type AppUsageResident } from '@/app/components/admin/AppUsagePanel';
import { UNIT_SCHEMES, officialUnitLabel } from '@/app/lib/bank-sms/unit-address';

interface Resident {
  id: number;
  name: string;
  apartment: string;
  phone: string;
  debt: number;
  area_sqm: number;
  building: string;
  block: string;
  entrance: string;
  floor: string;
  sokh_id: number;
  resident_type: string | null;
  household_size: number | null;
  move_in_date: string | null;
  profile_completed_at: string | null;
  monthly_fee: number | null;
  pending_claim: boolean;
  unit_kind: string | null;
  bank_customer_code: string | null;
  auth_user_id?: string | null;
}

const emptyForm = { name: '', apartment: '', phone: '', debt: '0', area_sqm: '0', building: '', resident_type: '', monthly_fee: '', unit_kind: 'household', bank_customer_code: '', council: '' };

const TYPE_LABELS: Record<string, string> = { owner: 'Эзэмшигч', tenant: 'Түрээслэгч', family: 'Гэр бүл' };
const COUNCIL_LABELS: Record<string, string> = { board: 'ТУЗ', audit: 'Хяналт' };
// Нүдэнд ижил харагддаг латин → кирилл үсэг (/api/auth/register-ийнхтэй ижил)
const LOOKALIKE: Record<string, string> = {
  a: 'а', b: 'б', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х', y: 'у', k: 'к', m: 'м', t: 'т', h: 'н',
};
const isPlaceholderName = (n: string) => /тоот\s*$/i.test(n || '') || /-р\s*байр/i.test(n || '');
const isComplete = (r: Resident) => !!r.resident_type && !isPlaceholderName(r.name);

// Машины `apartment` нь «12» эсвэл олон орц/байртай СӨХ-д байртай нь «33Г-12» байж болно —
// тоот нь байр бүрд 1-ээс эхэлдэг бол зөвхөн тоогоор нь холбохоор өөр байрны айлд харагдана.
const aptKey = (v: unknown) => String(v ?? '').toLowerCase().replace(/\s+/g, '');
const platesOf = (plates: Record<string, string[]>, r: Resident) => [
  ...(r.building ? plates[aptKey(`${r.building}-${r.apartment}`)] || [] : []),
  ...(plates[aptKey(r.apartment)] || []),
];

export default function AdminResidents() {
  const [residents, setResidents] = useState<Resident[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState<number | null>(null);
  const [orgFee, setOrgFee] = useState(0);                                  // СӨХ-ийн ерөнхий тариф
  // Нээлттэй нэхэмжлэх: өмнөх саруудын үлдэгдэл + энэ сарын нэхэмжлэхийн үлдэгдэл (байвал)
  const [dueBy, setDueBy] = useState<Record<number, { past: number; cur: number | null }>>({});
  const [platesByApt, setPlatesByApt] = useState<Record<string, string[]>>({}); // тоот → улсын дугаарууд
  const [agreementFor, setAgreementFor] = useState<number | null>(null);    // өрийн гэрээ байгуулах айл
  const [appById, setAppById] = useState<Record<number, AppUsageResident>>({}); // айл → апп-д нэвтэрсэн эсэх
  const [onlyNoApp, setOnlyNoApp] = useState(false);
  // Ангилал: эзэмшил (owner/tenant/family) эсвэл зөвлөл (board/audit)
  const [category, setCategory] = useState('');                        // зөвхөн апп-д ороогүй айлыг харуулах
  const [sokhId, setSokhId] = useState(0);
  // Хаягаар хайх: Байр → Орц → Тоот. Тоот ганц айлд таарвал тэр айлыг ганцаарчлан нээнэ.
  const [pathB, setPathB] = useState('');                                   // '' = бүх байр
  const [pathE, setPathE] = useState('');                                   // '' = бүх орц
  const [pathApt, setPathApt] = useState('');
  const [focusId, setFocusId] = useState<number | null>(null);              // ганцаарчлан харж буй айл
  const [matchIdx, setMatchIdx] = useState(0);                              // олдсон айлуудын хэд дэх дээр зогсож байгаа
  const [showAgreement, setShowAgreement] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});   // тоот → мөрийн DOM (хайлтаар гүйлгэхэд)

  // Айлын сарын төлбөр: тусгай тариф байвал түүнийг, үгүй бол СӨХ-ийн ерөнхий дүнг
  const feeOf = (r: Resident) => Number(r.monthly_fee ?? orgFee) || 0;
  // Айлаас нэхэх дүн = өмнөх саруудын үлдэгдэл + энэ сарын (нэхэмжлэх үүссэн бол түүний үлдэгдэл)
  const prevOf = (r: Resident) => Math.max(Number(r.debt) || 0, dueBy[r.id]?.past || 0);
  const curOf = (r: Resident) => dueBy[r.id]?.cur ?? feeOf(r);
  const totalOf = (r: Resident) => prevOf(r) + curOf(r);

  // Тоотын доор зөвхөн байрны нэрийг харуулна (талбай нь өөрийн баганатай)
  const locationOf = (r: Resident) => (r.building || '').trim();

  // ---- Хайлт ----------------------------------------------------------------
  // СӨХ бүрийн дугаарлалт өөр өөр (Бадрах: 7 байранд 0–144 тоот ДАВТАГДДАГ,
  // Өргөө-142: 801–1211 давхардалгүй). Тиймээс тогтсон загвар шаардахгүй:
  // хайлтын мөрийг үг/тоо болгон хуваагаад, ХЭСЭГ БҮР нь аль нэг талбарт
  // таарсан айлыг олдсонд тооцно. Ингэснээр «88-14», «88 14», «14 88» бүгд ажиллана.
  // Байрны нэрэнд «23А», «22Б» гэх мэт кирилл үсэг ордог. Латин «a» нь кирилл
  // «а»-тай нүдэнд ижил харагддаг тул гараас аль нь ч бичигдэж болно —
  // хайлтын мөр, өгөгдөл хоёрыг ижил аргаар нэгтгэвэл аль нь ч таарна.
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase()
    .replace(/[a-z]/g, ch => LOOKALIKE[ch] ?? ch);
  const tokenize = (s: string) => norm(s).split(/[\s\-–—/,.]+/).filter(Boolean);

  // strict = цэвэр тоог ЯГ таарахаар нь шалгана («14» гэхэд 114, 140–144 гарахгүй).
  const hitsToken = (r: Resident, t: string, strict: boolean) => {
    const apt = norm(r.apartment);
    const bld = norm(r.building);
    if (strict && /^\d+$/.test(t)) {
      return apt === t || bld === t || (t.length >= 3 && norm(r.phone).includes(t));
    }
    return apt.includes(t) || bld.includes(t) || norm(r.name).includes(t) ||
      norm(r.phone).includes(t) || norm(r.block).includes(t) ||
      norm(r.entrance).includes(t) || norm(r.floor).includes(t);
  };

  const findMatches = (list: Resident[], q: string) => {
    const tokens = tokenize(q);
    if (!tokens.length) return [];
    const strict = list.filter(r => tokens.every(t => hitsToken(r, t, true)));
    // Яг таарах нь олдоогүй бол сул шалгуураар дахин хайна (дутуу бичсэн байж болно)
    return strict.length ? strict : list.filter(r => tokens.every(t => hitsToken(r, t, false)));
  };

  // Апп: тухайн айл нэвтэрч үзсэн эсэх (auth-ийн өгөгдөл тул тусдаа API-аас)
  const appOf = (r: Resident) => appById[r.id] || null;
  const signedIn = (r: Resident) => !!appOf(r)?.last_sign_in_at;

  // Аж ахуйн нэгж үү, айл өрх үү (unit_kind багана хоосон бол айл гэж үзнэ)
  const isBusiness = (r: Resident) => r.unit_kind === 'business';

  // Оршин суугчийн нууц үгийг түр нууц үг (= утасны дугаар) болгож сэргээнэ
  const resetPassword = async (r: Resident) => {
    if (!r.phone) {
      alert('Энэ оршин суугчид утасны дугаар бүртгэгдээгүй байна. Эхлээд "Засах"-аас дугаарыг нь оруулна уу.');
      return;
    }
    if (!confirm(`${r.apartment} тоот (${r.phone}) — нууц үгийг нь утасны дугаар болгож сэргээх үү?`)) return;

    setResetting(r.id);
    try {
      const res = await fetch('/api/admin/residents/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ residentId: r.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Сэргээж чадсангүй');
      } else {
        alert(
          `Сэргээлээ.\n\n${r.apartment} тоот\nНэвтрэх нэр: ${data.phone}\nТүр нууц үг: ${data.tempPassword}\n\n` +
          'Оршин суугчид дамжуулаад, нэвтэрсний дараа "Миний мэдээлэл" хэсгээс нууц үгээ солихыг сануулна уу.'
        );
      }
    } catch {
      alert('Сервертэй холбогдож чадсангүй');
    }
    setResetting(null);
  };

  useEffect(() => { fetchResidents(); }, []);

  // Апп-д нэвтэрсэн эсэх нь Supabase-ийн auth хүснэгтээс уншигддаг тул жагсаалтаас
  // удаан ирдэг. Тусад нь ачаалж, хүснэгтийг хүлээлгэхгүй.
  useEffect(() => {
    fetchAppUsage().then(usage => {
      const map: Record<number, AppUsageResident> = {};
      for (const u of usage?.residents || []) map[u.id] = u;
      setAppById(map);
    });
  }, []);

  // ТУЗ / Хяналтын зөвлөлийн тэмдэглэгээ: resident_id → { council, phone }
  const [councilById, setCouncilById] = useState<Record<number, { council: 'board' | 'audit'; phone: string }>>({});
  const [councilBusy, setCouncilBusy] = useState<number | null>(null);

  const fetchCouncil = async () => {
    const { data, error } = await adminFrom('board_members').select('resident_id, council, phone_number');
    if (error) return; // миграц хийгдээгүй
    const map: Record<number, { council: 'board' | 'audit'; phone: string }> = {};
    for (const m of (data as { resident_id: number | null; council: 'board' | 'audit'; phone_number: string }[]) || []) {
      if (m.resident_id) map[m.resident_id] = { council: m.council, phone: m.phone_number };
    }
    setCouncilById(map);
  };

  const setCouncil = async (r: Resident, council: string) => {
    setCouncilBusy(r.id);
    try {
      const res = await fetch('/api/admin/council', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set', resident_id: r.id, council: council || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) alert(data.error || 'Хадгалж чадсангүй');
      await fetchCouncil();
    } finally {
      setCouncilBusy(null);
    }
  };

  useEffect(() => { fetchCouncil(); }, []);

  const fetchResidents = async () => {
    const sokhId = await getAdminSokhId();
    setSokhId(sokhId);
    // adminFrom proxy (service_role + tenant-scope) ашиглана — admin нь Supabase auth биш тул
    // anon client RLS-д бүх мөр блоклогддог. Бичих үйлдэлтэй ижил замаар уншина.
    const [{ data }, { data: org }, { data: cars }] = await Promise.all([
      adminFrom('residents').select('*').eq('sokh_id', sokhId),
      adminFrom('sokh_organizations').select('monthly_fee').eq('id', sokhId).single(),
      adminFrom('parking_vehicles').select('plate_number, apartment, status').eq('sokh_id', sokhId),
    ]);
    const cmp = (a?: string, b?: string) => (a || '').localeCompare(b || '', undefined, { numeric: true });
    const raw = ((data as unknown as Resident[]) || []).slice();

    // Олон байртай СӨХ-д тоот байр бүрт дахин эхэлдэг (Бадрах: 6 байранд 0–144).
    // Ийм үед байраар нь бүлэглэж эрэмбэлэхгүй бол жагсаалт 0,0,0,0,1,1,1… гэж
    // сүлжилдээд айлаа олохын аргагүй болдог. Харин байраа цөөхөн айлдаа бөглөсөн
    // СӨХ-д байраар эрэмбэлбэл тэр цөөхөн нь хамгийн ард үсэрдэг тул тоотоор нь
    // хэвээр үлдээнэ.
    const filled = raw.filter(r => (r.building || '').trim()).length;
    const distinct = new Set(raw.map(r => (r.building || '').trim()).filter(Boolean)).size;
    const groupByBuilding = distinct >= 2 && filled >= raw.length * 0.9;

    const rows = raw.sort((a, b) =>
      (groupByBuilding ? cmp(a.building, b.building) : 0) ||
      cmp(a.apartment, b.apartment) || a.id - b.id
    );

    // Машины бүртгэлийг тоотоор нь бүлэглэнэ (хассан машиныг оруулахгүй)
    const plates: Record<string, string[]> = {};
    for (const c of (cars as unknown as { plate_number: string; apartment: string; status: string }[]) || []) {
      // «—» = машины дугаар бүртгэгдээгүй зогсоол — машин биш
      if (!c.apartment || c.status === 'removed' || !/[\p{L}\p{N}]/u.test(c.plate_number)) continue;
      const key = aptKey(c.apartment);
      (plates[key] = plates[key] || []).push(c.plate_number);
    }

    setOrgFee(Number((org as unknown as { monthly_fee?: number } | null)?.monthly_fee) || 0);

    // Өр = нэхэмжлэхээс. residents.debt нь нэхэмжлэх үүсэхэд өөрчлөгддөггүй (ICTown-д бүгд 0)
    // тул зөвхөн түүнийг харуулбал төлөөгүй айлын өр 0 гэж харагддаг байв.
    // Сар бүр тусдаа нэхэмжлэх хэвээр — энд зөвхөн нийлүүлж харуулна.
    const now = new Date();
    const curKey = now.getFullYear() * 12 + now.getMonth() + 1;
    const due: Record<number, { past: number; cur: number | null }> = {};
    for (let from = 0; ; from += 1000) {
      const { data: inv } = await adminFrom('invoices')
        .select('resident_id,year,month,amount,total_amount,previous_balance,paid_amount,status')
        .eq('sokh_id', sokhId).order('id', { ascending: true }).range(from, from + 999);
      const rows = (inv as unknown as { resident_id: number; year: number; month: number; amount: number; total_amount: number | null;
        previous_balance: number | null; paid_amount: number | null; status: string }[]) || [];
      for (const i of rows) {
        const key = i.year * 12 + i.month;
        if (key > curKey) continue;                     // урьдчилж үүсгэсэн ирээдүйн сар
        const total = Number(i.total_amount ?? Number(i.amount) + Number(i.previous_balance || 0));
        const left = ['pending', 'overdue', 'partial'].includes(i.status) ? Math.max(0, total - Number(i.paid_amount || 0)) : 0;
        const d = (due[i.resident_id] = due[i.resident_id] || { past: 0, cur: null });
        if (key === curKey) d.cur = (d.cur || 0) + left; else d.past += left;
      }
      if (rows.length < 1000) break;
    }
    setDueBy(due);
    setPlatesByApt(plates);
    setResidents(rows);
    setLoading(false);
  };

  // ---- Хаягаар хайх (Байр → Орц → Тоот) ------------------------------------
  // Схемтэй СӨХ (ICTown): residents.building = «блок-орц» («2-2»), харин дарга
  // албан нэрээр (498-2) нь мэддэг тул сонголтод албан нэрийг харуулна.
  // Схемгүй СӨХ: байр = building, орц = entrance багана.
  const scheme = UNIT_SCHEMES[sokhId] || null;
  const bldOf = (r: Resident) => (r.building || '').trim();
  const inBuilding = (r: Resident, b: string) =>
    scheme ? bldOf(r).split('-')[0] === b && bldOf(r).includes('-') : bldOf(r) === b;
  const inEntrance = (r: Resident, b: string, e: string) =>
    scheme ? bldOf(r) === `${b}-${e}` : bldOf(r) === b && (r.entrance || '').trim() === e;
  const cmpNum = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

  const pathBuildings: { key: string; label: string; count: number; entrances: { key: string; count: number }[] }[] = scheme
    ? scheme.buildings.map(b => ({
        key: b.internal,
        label: b.official,
        count: residents.filter(r => inBuilding(r, b.internal)).length,
        entrances: b.entrances.map(e => ({
          key: e.entrance, count: residents.filter(r => inEntrance(r, b.internal, e.entrance)).length,
        })),
      }))
    : [...new Set(residents.map(bldOf).filter(Boolean))].sort(cmpNum).map(b => {
        const inB = residents.filter(r => bldOf(r) === b);
        return {
          key: b, label: b, count: inB.length,
          entrances: [...new Set(inB.map(r => (r.entrance || '').trim()).filter(Boolean))].sort(cmpNum)
            .map(e => ({ key: e, count: inB.filter(r => (r.entrance || '').trim() === e).length })),
        };
      });
  const showPath = !!scheme || pathBuildings.length >= 2;
  const pathEntrances = pathBuildings.find(b => b.key === pathB)?.entrances || [];

  const inPath = (r: Resident, b: string, e: string) =>
    (!b || inBuilding(r, b)) && (!b || !e || inEntrance(r, b, e));
  const aptEq = (r: Resident, apt: string) => norm(r.apartment) === norm(apt);
  const pathMatchesFor = (b: string, e: string, apt: string) =>
    apt.trim() ? residents.filter(r => inPath(r, b, e) && aptEq(r, apt)) : [];
  const pathMatches = pathMatchesFor(pathB, pathE, pathApt);

  // Хаяг өөрчлөгдөх бүрд: тоот ганц айлд таарвал тэр айлыг нээж, засах формыг бэлдэнэ
  const applyPath = (b: string, e: string, apt: string) => {
    setPathB(b); setPathE(e); setPathApt(apt); setMatchIdx(0);
    const m = pathMatchesFor(b, e, apt);
    if (m.length === 1) focusResident(m[0]);
    else setFocusId(null);
  };
  const clearPath = () => { setPathB(''); setPathE(''); setPathApt(''); setFocusId(null); };

  const focused = focusId != null ? residents.find(r => r.id === focusId) || null : null;
  const focusResident = (r: Resident) => {
    openEdit(r);
    setShowForm(false);   // форм нь ганцаарчилсан картын дотор харагдана
    setFocusId(r.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const closeFocus = () => { setFocusId(null); setEditId(null); setPathApt(''); };

  // Жагсаалтаас мөр ХАСАХ нь зөвхөн эдгээр сонголт. Текст хайлт мөр нуудаггүй —
  // олдсон айлыг тодруулж, түүн дээр нь аваачдаг (дарга хөршүүдийг нь хамт хардаг).
  const visible = residents.filter(r => {
    if (onlyNoApp && signedIn(r)) return false;
    if (category === 'board' || category === 'audit') { if (councilById[r.id]?.council !== category) return false; }
    else if (category && r.resident_type !== category) return false;
    if (!inPath(r, pathB, pathE)) return false;
    if (pathApt.trim() && !aptEq(r, pathApt)) return false;
    return true;
    // Баталгаажуулах хүлээж буй мөрийг дээр гаргана — дарга анзаарахгүй өнгөрөх ёсгүй
  }).sort((a, b) => Number(b.pending_claim) - Number(a.pending_claim));

  const buildings = [...new Set(residents.map(r => (r.building || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const matches = findMatches(visible, search);
  const matchIds = new Set(matches.map(m => m.id));
  const safeIdx = matches.length ? Math.min(matchIdx, matches.length - 1) : 0;
  const currentId = matches[safeIdx]?.id ?? null;
  const stepMatch = (d: number) => {
    if (matches.length) setMatchIdx((safeIdx + d + matches.length) % matches.length);
  };

  // Олдсон айлыг дэлгэцийн голд аваачна — 437 айлтай СӨХ-д дээш доош гүйлгэхгүй.
  // (Хуучин мөрийн дараалал тогтвортой тул зөвхөн id-аас хамаарна.)
  useEffect(() => {
    if (currentId == null) return;
    rowRefs.current[currentId]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [currentId]);

  const openAdd = () => {
    setEditId(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEdit = (r: Resident) => {
    setEditId(r.id);
    setForm({
      name: r.name, apartment: r.apartment, phone: r.phone || '',
      debt: String(r.debt), area_sqm: String(r.area_sqm || 0),
      building: r.building || '',
      resident_type: r.resident_type || '',
      monthly_fee: r.monthly_fee == null ? '' : String(r.monthly_fee),
      unit_kind: r.unit_kind === 'business' ? 'business' : 'household',
      bank_customer_code: r.bank_customer_code || '',
      council: councilById[r.id]?.council || '',
    });
    setShowForm(true);
  };

  const saveResident = async () => {
    if (!form.name || !form.apartment) return;
    setSaving(true);

    const payload = {
      name: form.name,
      apartment: form.apartment,
      phone: form.phone || null,
      debt: Number(form.debt) || 0,
      area_sqm: Number(form.area_sqm) || 0,
      building: form.building || null,
      resident_type: form.resident_type || null,
      unit_kind: form.unit_kind === 'business' ? 'business' : 'household',
      // Банкны и-биллингийн код — хоосон бол тоотыг нь ашиглана
      bank_customer_code: form.bank_customer_code.trim() || form.apartment,
      // Хоосон орхивол null — тэгвэл СӨХ-ийн ерөнхий тариф үйлчилнэ
      monthly_fee: form.monthly_fee === '' ? null : Number(form.monthly_fee) || 0,
    };

    // Утас солигдвол нэвтрэх бүртгэл нь ХУУЧИН дугаартаа үлдэнэ. "Нууц үг
    // сэргээх" дарж байж шинэ дугаар руу шилждэг тул даргад заавал сануулна.
    const prev = editId ? residents.find(r => r.id === editId) : null;
    const phoneChanged = !!prev && !!payload.phone && payload.phone !== (prev.phone || '');

    const { data: saved, error } = editId
      ? await adminFrom('residents').update(payload).eq('id', editId)
      : await adminFrom('residents').insert([payload]);

    setSaving(false);
    if (error) {
      alert(`Хадгалж чадсангүй: ${error}`);
      return;
    }

    // Зөвлөлийн тэмдэглэгээ өөрчлөгдсөн бол (утас хадгалагдсаны ДАРАА — сервер шинэ утсаар тэмдэглэнэ)
    const savedId = editId ?? (Array.isArray(saved) ? (saved[0] as { id?: number } | undefined)?.id : undefined);
    const prevCouncil = editId ? councilById[editId]?.council || '' : '';
    const phoneMoved = !!prev && (payload.phone || '') !== (prev.phone || '');
    if (savedId && (form.council !== prevCouncil || (form.council && phoneMoved))) {
      await setCouncil({ id: savedId } as Resident, form.council);
    }

    setShowForm(false);
    // Ганцаарчилсан карт дээр засвал тоот өөрчлөгдсөн ч тэр айл нээлттэй үлдэнэ
    if (editId && focusId === editId) setPathApt(payload.apartment);
    await fetchResidents();

    // Шинэ айл утастай нэмэгдвэл ч тэр дугаараар аль хэдийн бүртгүүлсэн хүнийг холбоно
    if (savedId && (phoneChanged || (!editId && payload.phone))) {
      const msg = await relinkPhones([savedId]);
      if (msg) alert(msg);
    }
  };

  // Утас солигдсон айлуудыг шинэ дугаарын нэвтрэх бүртгэлтэй холбоно. Даргад харуулах тайлбар буцаана.
  const relinkPhones = async (ids: number[]): Promise<string> => {
    if (!ids.length) return '';
    type R = { id: number; unit: string; status: string; otherResidentIds?: number[] };
    let results: R[] = [];
    try {
      const res = await fetch('/api/admin/residents/relink', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ residentIds: ids }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return `⚠️ Нэвтрэх бүртгэлийг шинэ дугаарт холбож чадсангүй: ${j.error || res.status}.\nТэр айлын «Нууц үг сэргээх» товчийг дарна уу.`;
      results = j.results || [];
    } catch {
      return '⚠️ Сервертэй холбогдож чадсангүй — нэвтрэх бүртгэл шинэ дугаарт холбогдоогүй. «Нууц үг сэргээх» дарна уу.';
    }
    await fetchResidents();
    const linked = results.filter(r => r.status === 'linked');
    const unlinked = results.filter(r => r.status === 'unlinked');
    const failed = results.filter(r => r.status === 'error');
    const lines: string[] = [];
    if (linked.length) {
      lines.push(`✅ ${linked.map(r => r.unit).join(', ')} — шинэ дугаараар бүртгүүлсэн хүний аппад холбогдлоо. Тэр өөрийн нууц үгээрээ нэвтэрнэ.`);
      const multi = linked.filter(r => r.otherResidentIds?.length);
      if (multi.length) lines.push(`ℹ️ ${multi.map(r => r.unit).join(', ')}: энэ дугаар өөр тоотод ч холбоотой байна — давхар мөр бол устгана уу.`);
    }
    if (unlinked.length) {
      lines.push(`🔓 ${unlinked.map(r => r.unit).join(', ')} — хуучин хүний нэвтрэх эрхийг салгалаа. Шинэ дугаараар апп-д бүртгэл алга:\n` +
        `оршин суугч апп-аас тоотоо сонгож бүртгүүлэхэд шууд холбогдоно, эсвэл «Нууц үг сэргээх» дарж түр нууц үг (= утас) өгнө үү.`);
    }
    if (failed.length) lines.push(`⚠️ ${failed.map(r => r.unit).join(', ')} — холбож чадсангүй, «Нууц үг сэргээх» дарна уу.`);
    return lines.length ? `Утас солигдлоо.\n\n${lines.join('\n\n')}` : '';
  };

  // Өөрөө бүртгүүлсэн айлыг дарга баталгаажуулна — үүний дараа тоо/дүнд орно
  const approveResident = async (r: Resident) => {
    // Энэ тоот аль хэдийн баталгаажсан айлтай бол баталгаажуулбал нэг тоот хоёр нэхэмжлэх,
    // хоёр өртэй болж төлбөр аль нэгд нь л ордог (ICTown 1-1-1102, 2-2-114, 2026-11-27).
    const same = residents.filter(x => x.id !== r.id && !x.pending_claim
      && norm(x.apartment) === norm(r.apartment) && norm(x.building || '') === norm(r.building || ''));
    if (same.length) {
      const unit = [r.building, r.apartment].filter(Boolean).join('-');
      const who = same.map(x => `${x.name}, ${x.phone || 'утасгүй'}`).join('; ');
      // Эзэн / оршин суугч солигдсон бол тоотыг (нэхэмжлэх, төлбөр, өртэй нь) энэ хүнд шилжүүлнэ.
      // Нэг тоотод ганц үндсэн мөр байвал л — олон бол юу болохыг дарга эхлээд цэгцэлнэ.
      if (same.length === 1 && r.auth_user_id && confirm(
        `${unit} тоот аль хэдийн бүртгэлтэй: ${who}.\n\n` +
        `${r.name} (${r.phone || 'утасгүй'}) энэ тоотын ШИНЭ эзэн / оршин суугч мөн үү?\n\n` +
        `OK — тоотыг ${r.name}-д шилжүүлнэ: нэхэмжлэх, төлбөр, өр нь хэвээр үлдэж, апп-д түүний нэрээр харагдана.\n` +
        `Өмнөх хүн (${same[0].name}) энэ тоотоор нэвтрэх эрхгүй болно. Энэ хүлээгдэж буй мөр устгагдана.\n\n` +
        `Цуцлах — юу ч өөрчлөхгүй (өөр тоот бол «Засах»-аар байр/тоотыг нь засна уу).`
      )) {
        const res = await fetch('/api/admin/residents/transfer-claim', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pendingId: r.id }),
        }).catch(() => null);
        const j = res ? await res.json().catch(() => ({})) : {};
        if (!res?.ok) { alert(`Шилжүүлж чадсангүй: ${j.error || 'сервертэй холбогдсонгүй'}`); return; }
        alert(`✅ ${j.unit} тоот одоо ${r.name}-ийнх. Тэр өөрийн утас, нууц үгээрээ нэвтэрч нэхэмжлэхээ харна.`);
        await fetchResidents();
        return;
      }
      if (same.length > 1 || !r.auth_user_id) alert(
        `${unit} тоот аль хэдийн бүртгэлтэй байна (${who}).\n\n` +
        `Баталгаажуулбал нэг тоот ХОЁР айл болж давхар нэхэмжлэгдэнэ, төлбөр аль нэгд нь л орно.\n` +
        `Хэрэв өөр тоот бол «Засах»-аар байр/тоотыг нь зөв болгоод баталгаажуулна уу.\n` +
        `Хэрэв ижил айлын гишүүн бол энэ мөрийг баталгаажуулалгүй үлдээнэ үү (нэхэмжлэх үндсэн мөрд очно).`
      );
      return;
    }
    if (!confirm(
      `${r.apartment} тоот — ${r.name} (${r.phone || 'утасгүй'})\n\n` +
      `Энэ хүн өөрөө бүртгүүлсэн байна. Үнэхээр танай СӨХ-ийн оршин суугч мөн бол\n` +
      `баталгаажуулна уу. Баталгаажуулсны дараа айлын тоо, нийт дүнд орно.\n\n` +
      `Баталгаажуулах уу?`
    )) return;
    await adminFrom('residents').update({ pending_claim: false }).eq('id', r.id);
    await fetchResidents();
  };

  const deleteResident = async (id: number) => {
    if (!confirm('Устгах уу?')) return;
    await adminFrom('residents').delete().eq('id', id);
    if (focusId === id) closeFocus();
    await fetchResidents();
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const text = await file.text();
    const lines = text.split('\n').filter(l => l.trim());

    // CSV: name,apartment,phone,building,block,entrance,floor,area_sqm,debt,monthly_fee,unit_kind
    // (Экспортын "plates" багана нь зөвхөн харах зориулалттай — машины бүртгэлийг
    //  Зогсоол цэснээс удирдана, эндээс импортлохгүй.)
    // Тоотоор нь тулгана: байгаа тоот бол ШИНЭЧИЛНЭ, байхгүй бол НЭМНЭ.
    // (Өмнө нь бүх мөрийг insert хийдэг байсан тул засварласан жагсаалт
    //  оруулахад бүх айл давхардаж ордог байв.)
    const parsed = lines.slice(1).map(line => {
      const cols = line.split(',').map(s => s.trim().replace(/"/g, ''));
      return {
        name: cols[0] || '', apartment: cols[1] || '', phone: cols[2] || '',
        building: cols[3] || '', block: cols[4] || '', entrance: cols[5] || '',
        floor: cols[6] || '', area_sqm: cols[7] || '', debt: cols[8] || '',
        monthly_fee: cols[9] || '', unit_kind: cols[10] || '',
      };
    }).filter(r => r.name && r.apartment);

    if (parsed.length === 0) {
      alert('CSV формат: name,apartment,phone,building,block,entrance,floor,area_sqm,debt,monthly_fee,unit_kind');
      return;
    }

    // Байр/блок + тоотоор тулгана. Тоот олон блокт давтагддаг (ICTown: 2-1 602, 5-1 602) тул
    // зөвхөн тоотоор Map хийвэл нэг блокийн мөр нөгөө блокийн айлыг дарж бичдэг байсан.
    const normB = (s: unknown) => String(s ?? '').trim().replace(/[\s/._–—-]+/g, '-');
    const unitKey = (b: unknown, a: unknown) => `${normB(b)}|${String(a ?? '').trim()}`;
    const byUnit = new Map<string, Resident[]>();
    const byAptList = new Map<string, Resident[]>();
    for (const r of residents) {
      const k = unitKey(r.building, r.apartment), a = String(r.apartment).trim();
      byUnit.set(k, [...(byUnit.get(k) || []), r]);
      byAptList.set(a, [...(byAptList.get(a) || []), r]);
    }
    // Нэг тоотод хэд хэдэн мөр (жнь өөрөө бүртгүүлсэн хүлээгдэж буй) байвал баталгаажсаныг нь сонгоно
    const pickOne = (list: Resident[]) => {
      const real = list.filter(r => !r.pending_claim);
      const pool = real.length ? real : list;
      return pool.length === 1 ? pool[0] : null;
    };
    type Target = { kind: 'update'; row: Resident } | { kind: 'insert' } | { kind: 'ambiguous'; count: number };
    const targetOf = (r: typeof parsed[number]): Target => {
      const sameUnit = byUnit.get(unitKey(r.building, r.apartment)) || [];
      if (sameUnit.length) {
        const one = pickOne(sameUnit);
        return one ? { kind: 'update', row: one } : { kind: 'ambiguous', count: sameUnit.length };
      }
      const sameApt = byAptList.get(r.apartment) || [];
      // CSV-д байр бичсэн: тэр байранд ийм тоот байхгүй бол шинэ айл. Харин байргүй
      // бүртгэгдсэн ганц айл байвал (байр ашигладаггүй СӨХ) түүнийг шинэчилнэ.
      if (r.building) {
        const noBuilding = sameApt.filter(x => !normB(x.building));
        const one = noBuilding.length ? pickOne(noBuilding) : null;
        return one && sameApt.length === noBuilding.length ? { kind: 'update', row: one } : { kind: 'insert' };
      }
      // CSV-д байр бичээгүй: тоот ганц айлд л таарвал шинэчилнэ, олон блокт байвал таамаглахгүй
      if (!sameApt.length) return { kind: 'insert' };
      const one = pickOne(sameApt);
      return one ? { kind: 'update', row: one } : { kind: 'ambiguous', count: sameApt.length };
    };
    const plan = parsed.map(r => ({ r, t: targetOf(r) }));
    const toUpdate = plan.filter(p => p.t.kind === 'update') as { r: typeof parsed[number]; t: { kind: 'update'; row: Resident } }[];
    const toInsert = plan.filter(p => p.t.kind === 'insert').map(p => p.r);
    const ambiguous = plan.filter(p => p.t.kind === 'ambiguous').map(p => [p.r.building, p.r.apartment].filter(Boolean).join(' '));

    const proceed = confirm(
      `${parsed.length} мөр уншлаа:\n\n` +
      `• Байгаа ${toUpdate.length} тоот ШИНЭЧЛЭГДЭНЭ\n` +
      `• Шинэ ${toInsert.length} тоот НЭМЭГДЭНЭ\n` +
      (ambiguous.length
        ? `• ${ambiguous.length} мөр АЛГАСАГДАНА — тоот нь олон блокт байгаа тул «building» баганад блокийг бичнэ үү:\n  ${ambiguous.slice(0, 15).join(', ')}${ambiguous.length > 15 ? '…' : ''}\n`
        : '') +
      `\n` +
      `Хоосон үлдээсэн нүд байвал тэр талбар хэвээрээ үлдэнэ.\n\n` +
      `Үргэлжлүүлэх үү?`
    );
    if (!proceed) { if (fileRef.current) fileRef.current.value = ''; return; }

    // Зөвхөн бөглөсөн нүдийг бичнэ — хоосон нүд байгаа өгөгдлийг арилгахгүй.
    const patchOf = (r: typeof parsed[number]) => {
      const p: Record<string, unknown> = {};
      if (r.name) p.name = r.name;
      if (r.phone) p.phone = r.phone;
      if (r.building) p.building = r.building;
      if (r.block) p.block = r.block;
      if (r.entrance) p.entrance = r.entrance;
      if (r.floor) p.floor = r.floor;
      if (r.area_sqm !== '') p.area_sqm = Number(r.area_sqm) || 0;
      if (r.debt !== '') p.debt = Number(r.debt) || 0;
      if (r.monthly_fee !== '') p.monthly_fee = Number(r.monthly_fee) || 0;
      // "ААН", "аж ахуйн нэгж", "business" → аж ахуйн нэгж; бусад бөглөсөн утга → айл
      if (r.unit_kind !== '') {
        p.unit_kind = /аан|аж ахуй|business/i.test(r.unit_kind) ? 'business' : 'household';
      }
      return p;
    };

    let updated = 0, inserted = 0, failed = 0;
    const phoneChanged: string[] = [];

    for (const { r, t: { row } } of toUpdate) {
      if (r.phone && r.phone !== (row.phone || '')) phoneChanged.push([row.building, r.apartment].filter(Boolean).join(' '));
      const { error } = await adminFrom('residents').update(patchOf(r)).eq('id', row.id);
      if (error) failed++; else updated++;
    }

    if (toInsert.length) {
      const { error } = await adminFrom('residents').insert(
        toInsert.map(r => ({ apartment: r.apartment, ...patchOf(r) }))
      );
      if (error) failed += toInsert.length; else inserted = toInsert.length;
    }

    const needsReset = [...phoneChanged, ...toInsert.map(r => [r.building, r.apartment].filter(Boolean).join(' '))];
    alert(
      `Дууслаа.\n\n` +
      `Шинэчилсэн : ${updated}\n` +
      `Нэмсэн     : ${inserted}\n` +
      (ambiguous.length ? `Алгассан   : ${ambiguous.length} (блок тодорхойгүй)\n` : '') +
      (failed ? `Алдаа      : ${failed}\n` : '') +
      (needsReset.length
        ? `\n⚠️ Утас нь солигдсон/шинэ ${needsReset.length} айл дээр "Нууц үг сэргээх" дарж өгнө үү,\n` +
          `эс бөгөөс тэд нэвтэрч чадахгүй:\n${needsReset.join(', ')}`
        : '')
    );
    await fetchResidents();
    if (fileRef.current) fileRef.current.value = '';
  };

  const exportCSV = () => {
    const header = 'name,apartment,phone,building,block,entrance,floor,area_sqm,debt,monthly_fee,unit_kind,plates\n';
    const rows = residents.map(r =>
      `"${r.name}","${r.apartment}","${r.phone || ''}","${r.building || ''}","${r.block || ''}","${r.entrance || ''}","${r.floor || ''}",${r.area_sqm || 0},${prevOf(r)},${r.monthly_fee ?? ''},"${isBusiness(r) ? 'ААН' : 'айл'}","${platesOf(platesByApt, r).join(' ')}"`
    ).join('\n');
    const blob = new Blob(['\ufeff' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'residents.csv'; a.click();
  };

  // Баталгаажаагүй мөрийг тоо/дүнд оруулахгүй — эс бөгөөс хэн ч бүртгүүлээд
  // даргын тайланг гажуудуулж чадна.
  const confirmed = residents.filter(r => !r.pending_claim);
  const pendingCount = residents.length - confirmed.length;
  const businessCount = confirmed.filter(isBusiness).length;
  const totalDebt = visible.filter(r => !r.pending_claim).reduce((s, r) => s + prevOf(r), 0);
  const totalFee = visible.filter(r => !r.pending_claim).reduce((s, r) => s + curOf(r), 0);
  const completedCount = confirmed.filter(isComplete).length;
  const completedPct = confirmed.length ? Math.round((completedCount / confirmed.length) * 100) : 0;
  // Апп татаж нэвтэрсэн айл (бүх мөрөөр — өөрөө бүртгүүлсэн нь ч аппаараа орсон)
  const appCount = residents.filter(signedIn).length;
  const appPct = residents.length ? Math.round((appCount / residents.length) * 100) : 0;

  // Нүд бүрийн дээр нэр нь бичээстэй байна — бөглөсний дараа ч ямар
  // талбар болох нь харагдана (placeholder бол бөглөхөд алга болдог)
  const formFields = (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <Field label="Нэр" required>
        <input placeholder="Овог нэр" value={form.name} onChange={e => setForm({...form, name: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field label="Тоот" required>
        <input placeholder="жнь: 101" value={form.apartment} onChange={e => setForm({...form, apartment: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field label="Утас">
        <input placeholder="99001122" value={form.phone} onChange={e => setForm({...form, phone: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field label="Байр">
        <input placeholder="жнь: 1-р байр" value={form.building} onChange={e => setForm({...form, building: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field label="Хэлбэр">
        <select value={form.unit_kind} onChange={e => setForm({...form, unit_kind: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm">
          <option value="household">🏠 Айл өрх</option>
          <option value="business">🏢 Аж ахуйн нэгж</option>
        </select>
      </Field>
      <Field label="Талбай (мкв)">
        <input placeholder="жнь: 42.5" type="number" step="0.1" value={form.area_sqm} onChange={e => setForm({...form, area_sqm: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field label="Өмнөх үлдэгдэл (₮)" hint="Энэ айлын өмнөх саруудаас үлдсэн өр">
        <input placeholder="0" type="number" value={form.debt} onChange={e => setForm({...form, debt: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field
        label="Сарын төлбөр (₮)"
        hint={orgFee
          ? `Хоосон орхивол СӨХ-ийн ерөнхий тариф (${orgFee.toLocaleString()}₮) үйлчилнэ`
          : 'Зөвхөн энэ тоотод тусгай тариф тогтоох бол бөглөнө'}
      >
        <input
          placeholder={orgFee ? `Хоосон = ${orgFee.toLocaleString()}₮` : 'Тусгай тариф'}
          type="number"
          value={form.monthly_fee}
          onChange={e => setForm({...form, monthly_fee: e.target.value})}
          className="w-full border rounded-lg px-3 py-2 text-sm"
        />
      </Field>
      <Field label="Банкны код" hint="И-биллингийн хэрэглэгчийн код. Хоосон бол тоотыг ашиглана.">
        <input placeholder={form.apartment || 'тоот'} value={form.bank_customer_code} onChange={e => setForm({...form, bank_customer_code: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" />
      </Field>
      <Field label="Эзэмшил">
        <select value={form.resident_type} onChange={e => setForm({...form, resident_type: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm text-gray-600">
          <option value="">Сонгоогүй</option>
          <option value="owner">Эзэмшигч</option>
          <option value="tenant">Түрээслэгч</option>
          <option value="family">Гэр бүлийн гишүүн</option>
        </select>
      </Field>
      <Field label="Зөвлөл" hint="ТУЗ / Хяналтын гишүүнд апп дээр «🏛 Зөвлөл» хэсэг нээгдэнэ. Утас заавал байх ёстой.">
        <select value={form.council} onChange={e => setForm({...form, council: e.target.value})}
                className={`w-full border rounded-lg px-3 py-2 text-sm ${form.council ? 'text-blue-700 bg-blue-50' : 'text-gray-600'}`}>
          <option value="">Гишүүн биш</option>
          <option value="board">🏛 ТУЗ-ийн гишүүн</option>
          <option value="audit">🏛 Хяналтын зөвлөлийн гишүүн</option>
        </select>
      </Field>
    </div>
  );

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">👥 Оршин суугчид</h1>
          <p className="text-sm text-gray-500">
            {confirmed.length - businessCount} айл
            {businessCount > 0 && <> &middot; {businessCount} аж ахуйн нэгж</>}
            &middot; Өмнөх үлдэгдэл: {totalDebt.toLocaleString()}₮
            &middot; Энэ сар: {totalFee.toLocaleString()}₮
            &middot; Нийт: <b>{(totalDebt + totalFee).toLocaleString()}₮</b>
            &middot; <span className={completedPct >= 80 ? 'text-green-600' : completedPct >= 40 ? 'text-amber-600' : 'text-red-500'}>
              Бүрдэлт: {completedCount}/{confirmed.length} ({completedPct}%)
            </span>
            &middot; <span className={appPct >= 60 ? 'text-green-600' : appPct >= 25 ? 'text-amber-600' : 'text-gray-500'}>
              📱 Апп: {appCount}/{residents.length} ({appPct}%)
            </span>
            {pendingCount > 0 && (
              <> &middot; <span className="text-orange-600 font-semibold">
                ⏳ {pendingCount} хүн баталгаажуулахыг хүлээж байна
              </span></>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={exportCSV} className="px-4 py-2 bg-gray-200 rounded-lg text-sm hover:bg-gray-300">📥 Экспорт</button>
          <label className="px-4 py-2 bg-green-100 text-green-700 rounded-lg text-sm cursor-pointer hover:bg-green-200">
            📤 Импорт
            <input ref={fileRef} type="file" accept=".csv,.txt" className="hidden" onChange={handleFileImport} />
          </label>
          <button
            onClick={() => { setAgreementFor(null); setShowAgreement(true); }}
            className="px-4 py-2 bg-amber-100 text-amber-800 rounded-lg text-sm hover:bg-amber-200"
          >
            🤝 Гэрээ байгуулах
          </button>
          <button onClick={openAdd} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700">+ Нэмэх</button>
        </div>
      </div>

      <div className="flex items-center gap-3 mb-2">
        <div className="flex-1 flex items-center gap-2 border rounded-lg px-3 py-1.5 focus-within:border-blue-400">
          <span className="text-gray-400 text-sm">🔍</span>
          <input
            placeholder={buildings.length >= 2
              ? `Нэр, утас, эсвэл «${buildings[0]}-101» гэж байр-тоотоор хайх...`
              : 'Нэр, тоот, утас, байраар хайх...'}
            value={search}
            onChange={(e) => { setSearch(e.target.value); setMatchIdx(0); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); stepMatch(e.shiftKey ? -1 : 1); } }}
            className="flex-1 py-0.5 text-sm outline-none"
          />
          {/* Хайлт мөр нууxгүй — олдсоныг нь тодруулж, дээр нь аваачна */}
          {search.trim() && (matches.length ? (
            <div className="flex items-center gap-1 whitespace-nowrap">
              <span className="text-xs text-gray-500">{safeIdx + 1} / {matches.length}</span>
              <button type="button" onClick={() => { const r = matches[safeIdx]; if (r) focusResident(r); }}
                      title="Энэ айлыг ганцаарчлан нээж засах"
                      className="px-1.5 text-xs text-blue-600 hover:underline">нээх</button>
              <button type="button" onClick={() => stepMatch(-1)} title="Өмнөх (Shift+Enter)"
                      className="px-1.5 text-gray-500 hover:text-gray-800">‹</button>
              <button type="button" onClick={() => stepMatch(1)} title="Дараах (Enter)"
                      className="px-1.5 text-gray-500 hover:text-gray-800">›</button>
              <button type="button" onClick={() => { setSearch(''); setMatchIdx(0); }} title="Цэвэрлэх"
                      className="px-1 text-gray-400 hover:text-gray-700">✕</button>
            </div>
          ) : (
            <span className="text-xs text-red-500 whitespace-nowrap">олдсонгүй</span>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600 whitespace-nowrap cursor-pointer">
          <input type="checkbox" checked={onlyNoApp}
                 onChange={e => { setOnlyNoApp(e.target.checked); setMatchIdx(0); }} />
          Зөвхөн апп татаагүй айл
        </label>
        <select value={category} onChange={e => { setCategory(e.target.value); setMatchIdx(0); }}
                title="Эзэмшил эсвэл ТУЗ / Хяналтын зөвлөлөөр шүүх"
                className="text-sm border rounded-lg px-2 py-1.5 text-gray-600">
          <option value="">Бүх ангилал</option>
          <option value="owner">Эзэмшигч</option>
          <option value="tenant">Түрээслэгч</option>
          <option value="family">Гэр бүлийн гишүүн</option>
          <option value="board">🏛 ТУЗ ({Object.values(councilById).filter(c => c.council === 'board').length})</option>
          <option value="audit">🏛 Хяналтын зөвлөл ({Object.values(councilById).filter(c => c.council === 'audit').length})</option>
        </select>
      </div>

      {/* Хаягаар хайх: Байр → Орц → Тоот. Тоот олон байранд давтагддаг тул
          байраа сонгоод тоотоо бичихэд тэр айл ганцаараа нээгдэнэ. */}
      {showPath && (
        <div className="flex flex-wrap items-center gap-2 mb-4 bg-gray-50 border rounded-lg px-3 py-2">
          <span className="text-xs text-gray-500">📍 Хаягаар:</span>
          <select
            value={pathB}
            onChange={e => {
              const b = e.target.value;
              const ents = pathBuildings.find(x => x.key === b)?.entrances || [];
              applyPath(b, ents.length === 1 ? ents[0].key : '', pathApt);
            }}
            className="border rounded-lg px-2 py-1.5 text-sm bg-white"
          >
            <option value="">Бүх байр ({residents.length})</option>
            {pathBuildings.map(b => (
              <option key={b.key} value={b.key}>{b.label} байр ({b.count})</option>
            ))}
          </select>
          {pathB && pathEntrances.length > 1 && (
            <select
              value={pathE}
              onChange={e => applyPath(pathB, e.target.value, pathApt)}
              className="border rounded-lg px-2 py-1.5 text-sm bg-white"
            >
              <option value="">Бүх орц</option>
              {pathEntrances.map(e => (
                <option key={e.key} value={e.key}>{e.key}-р орц ({e.count})</option>
              ))}
            </select>
          )}
          <input
            placeholder="Тоот"
            inputMode="numeric"
            value={pathApt}
            onChange={e => applyPath(pathB, pathE, e.target.value)}
            className="border rounded-lg px-2 py-1.5 text-sm w-24 bg-white"
          />
          {pathApt.trim() && (
            pathMatches.length === 0 ? <span className="text-xs text-red-500">олдсонгүй</span>
            : pathMatches.length > 1 ? <span className="text-xs text-amber-600">{pathMatches.length} айл — байр/орцоо сонгоно уу</span>
            : <span className="text-xs text-green-600">✓ олдлоо</span>
          )}
          {(pathB || pathE || pathApt) && (
            <button type="button" onClick={clearPath} className="text-xs text-gray-400 hover:text-gray-700">✕ Цэвэрлэх</button>
          )}
        </div>
      )}

      {/* Ганцаарчилсан айл — зөвхөн энэ айлын мэдээлэл, шууд засна */}
      {focused && (
        <div className="bg-white border-2 border-blue-400 rounded-xl p-4 mb-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <div className="text-xs text-gray-400">
                {officialUnitLabel(sokhId, focused.building, focused.apartment)
                  || [focused.building && `${focused.building} байр`, focused.entrance && `${focused.entrance}-р орц`].filter(Boolean).join(' · ')}
              </div>
              <h3 className="text-lg font-bold">
                {focused.apartment} тоот — {focused.name}
                {focused.pending_claim && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-orange-200 text-orange-800 align-middle">өөрөө бүртгүүлсэн</span>}
              </h3>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600 mt-1">
                <span>📞 {focused.phone || '—'}</span>
                <span>📱 {signedIn(focused)
                  ? `Нэвтэрсэн (${fmtDate(appOf(focused)!.last_sign_in_at)})`
                  : (focused.phone || '').trim() ? 'Апп-д ороогүй' : 'Утасгүй'}</span>
                <span>🚗 {platesOf(platesByApt, focused).join(', ') || '—'}</span>
                {councilById[focused.id] && <span>🏛 {councilById[focused.id].council === 'board' ? 'ТУЗ' : 'Хяналт'}</span>}
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-gray-400">Өмнөх үлдэгдэл + энэ сар = нэхэх дүн</div>
              <div className={`text-sm font-semibold ${prevOf(focused) > 0 ? 'text-red-500' : 'text-green-600'}`}>
                {prevOf(focused).toLocaleString()}₮ + {curOf(focused).toLocaleString()}₮
              </div>
              <div className="text-lg font-bold">{totalOf(focused).toLocaleString()}₮</div>
            </div>
          </div>

          {formFields}

          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button onClick={saveResident} disabled={saving} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50">
              {saving ? 'Хадгалж байна...' : 'Хадгалах'}
            </button>
            <button onClick={() => focusResident(focused)} title="Засварыг буцааж хадгалсан утга руу нь оруулах"
                    className="px-4 py-2 border rounded-lg text-sm">Буцаах</button>
            {focused.pending_claim && (
              <button onClick={() => approveResident(focused)} className="px-3 py-2 bg-green-600 text-white rounded-lg text-sm">✓ Баталгаажуулах</button>
            )}
            {prevOf(focused) > 0 && (
              <button onClick={() => { setAgreementFor(focused.id); setShowAgreement(true); }}
                      className="px-3 py-2 bg-amber-100 text-amber-800 rounded-lg text-sm">🤝 Гэрээ</button>
            )}
            <button onClick={() => resetPassword(focused)} disabled={resetting === focused.id}
                    className="px-3 py-2 text-amber-700 text-sm hover:underline disabled:text-gray-300">
              {resetting === focused.id ? 'Сэргээж байна...' : 'Нууц үг сэргээх'}
            </button>
            <button onClick={() => deleteResident(focused.id)} className="px-3 py-2 text-red-500 text-sm hover:underline">Устгах</button>
            <button onClick={closeFocus} className="ml-auto px-4 py-2 bg-gray-100 rounded-lg text-sm hover:bg-gray-200">← Бүх айл</button>
          </div>
        </div>
      )}

      {/* Form */}
      {showForm && !focused && (
        <div className="bg-white border rounded-xl p-4 mb-4">
          <h3 className="font-semibold mb-3">{editId ? 'Засах' : 'Шинэ оршин суугч'}</h3>
          {formFields}
          <div className="flex gap-2 mt-3">
            <button onClick={() => setShowForm(false)} className="px-4 py-2 border rounded-lg text-sm">Цуцлах</button>
            <button onClick={saveResident} disabled={saving} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50">
              {saving ? 'Хадгалж байна...' : 'Хадгалах'}
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      {focused ? null : loading ? (
        <p className="text-gray-400 py-8 text-center">Ачаалж байна...</p>
      ) : (
        <div className="bg-white rounded-xl border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-3 py-3">№</th>
                  <th className="px-3 py-3">Нэр</th>
                  <th className="px-3 py-3">Тоот</th>
                  <th className="px-3 py-3 text-right">Талбай (мкв)</th>
                  <th className="px-3 py-3">Хэлбэр</th>
                  <th className="px-3 py-3">Эзэмшлийн төрөл</th>
                  <th className="px-3 py-3">Утас</th>
                  <th className="px-3 py-3">Апп</th>
                  <th className="px-3 py-3" title="ТУЗ / Хяналтын зөвлөлийн гишүүнд апп дээр «🏛 Зөвлөл» хэсэг нээгдэнэ">Зөвлөл</th>
                  <th className="px-3 py-3">Машины бүртгэл</th>
                  <th className="px-3 py-3 text-right">Өмнөх үлдэгдэл</th>
                  <th className="px-3 py-3 text-right" title="Энэ сарын нэхэмжлэхийн үлдэгдэл (нэхэмжлэх үүсээгүй бол тариф)">Энэ сар</th>
                  <th className="px-3 py-3 text-right" title="Айлаас нэхэх дүн = өмнөх үлдэгдэл + энэ сар">Нэхэх дүн</th>
                  <th className="px-3 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r, i) => (
                  <tr
                    key={r.id}
                    ref={el => { rowRefs.current[r.id] = el; }}
                    className={`border-t text-sm ${
                      currentId === r.id ? 'bg-amber-200 font-semibold'
                      : matchIds.has(r.id) ? 'bg-amber-50'
                      : r.pending_claim ? 'bg-orange-50 hover:bg-orange-100'
                      : 'hover:bg-gray-50'}`}
                  >
                    <td className="px-3 py-2.5 text-gray-400 text-xs">{i + 1}</td>
                    <td className="px-3 py-2.5 font-medium">
                      {r.name}
                      {r.pending_claim && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-orange-200 text-orange-800 align-middle">өөрөө бүртгүүлсэн</span>}
                      {!r.pending_claim && !isComplete(r) && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 align-middle">дутуу</span>}
                    </td>
                    <td className="px-3 py-2.5 font-medium">
                      {r.apartment}
                      {/* Байрны нэрийг тоотын доор жижгээр — багана нэмэхгүйгээр мэдээллийг хадгална */}
                      {locationOf(r) && <div className="text-[10px] text-gray-400 font-normal">{locationOf(r)}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right text-gray-600">
                      {r.area_sqm > 0 ? r.area_sqm : <span className="text-gray-300">-</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`text-[11px] px-2 py-0.5 rounded-full ${isBusiness(r) ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-600'}`}>
                        {isBusiness(r) ? '🏢 Аж ахуйн нэгж' : '🏠 Айл'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-gray-500">
                      {r.resident_type ? TYPE_LABELS[r.resident_type] || r.resident_type : <span className="text-gray-300">-</span>}
                      {councilById[r.id] && (
                        <span className={`ml-1 text-[10px] px-1.5 py-0.5 rounded-full ${councilById[r.id].council === 'board' ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'}`}>
                          🏛 {COUNCIL_LABELS[councilById[r.id].council]}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-gray-500">{r.phone || '-'}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {signedIn(r) ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-100 text-green-700"
                              title={`Сүүлд нэвтэрсэн: ${fmtDate(appOf(r)!.last_sign_in_at)}`}>
                          ✅ Нэвтэрсэн
                        </span>
                      ) : (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-500"
                              title={(r.phone || '').trim()
                                ? 'Энэ айл аппаар хараахан нэвтрээгүй байна'
                                : 'Утасны дугаар бүртгэгдээгүй тул нэвтэрч чадахгүй'}>
                          {(r.phone || '').trim() ? '⬜ Ороогүй' : '⚠️ Утасгүй'}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <select
                        value={councilById[r.id]?.council || ''}
                        disabled={councilBusy === r.id}
                        onChange={e => setCouncil(r, e.target.value)}
                        className={`text-[11px] border rounded px-1 py-0.5 ${
                          councilById[r.id]?.council === 'board' ? 'bg-blue-50 border-blue-200 text-blue-700'
                          : councilById[r.id]?.council === 'audit' ? 'bg-purple-50 border-purple-200 text-purple-700'
                          : 'border-gray-200 text-gray-400'}`}
                      >
                        <option value="">—</option>
                        <option value="board">ТУЗ</option>
                        <option value="audit">Хяналт</option>
                      </select>
                      {councilById[r.id] && (r.phone || '').trim() !== councilById[r.id].phone && (
                        <button
                          onClick={() => setCouncil(r, councilById[r.id].council)}
                          className="block text-[10px] text-red-500 hover:underline"
                          title={`Тэмдэглэх үеийн утас: ${councilById[r.id].phone}. Энэ хүн мөн бол дарж шинэ утсыг баталгаажуулна уу — тэр болтол «Зөвлөл» хэсэг хаалттай.`}
                        >
                          ⚠️ утас зөрсөн · батлах
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-gray-500">
                      {platesOf(platesByApt, r).length
                        ? platesOf(platesByApt, r).join(', ')
                        : <span className="text-gray-300">-</span>}
                    </td>
                    <td className={`px-3 py-2.5 text-right font-semibold ${prevOf(r) > 0 ? 'text-red-500' : 'text-green-500'}`}>
                      {prevOf(r) > 0 ? `${prevOf(r).toLocaleString()}₮` : '0₮'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-gray-600">
                      {curOf(r) ? `${curOf(r).toLocaleString()}₮` : dueBy[r.id]?.cur === 0 ? <span className="text-green-500">төлсөн</span> : <span className="text-gray-300">-</span>}
                      {dueBy[r.id]?.cur == null && r.monthly_fee == null && orgFee > 0 && <div className="text-[10px] text-gray-300">ерөнхий</div>}
                      {dueBy[r.id]?.cur != null && curOf(r) > 0 && curOf(r) !== feeOf(r) && <div className="text-[10px] text-gray-400">тариф {feeOf(r).toLocaleString()}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-gray-800">
                      {totalOf(r).toLocaleString()}₮
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {r.pending_claim && (
                        <button onClick={() => approveResident(r)} className="text-white bg-green-600 text-xs mr-2 px-2 py-1 rounded hover:bg-green-700">
                          ✓ Баталгаажуулах
                        </button>
                      )}
                      {prevOf(r) > 0 && (
                        <button
                          onClick={() => { setAgreementFor(r.id); setShowAgreement(true); }}
                          title="Өрөө хуваан төлөх гэрээ байгуулах"
                          className="text-amber-600 text-xs mr-2 hover:underline"
                        >
                          Гэрээ
                        </button>
                      )}
                      <button onClick={() => focusResident(r)} className="text-blue-500 text-xs mr-2 hover:underline">Засах</button>
                      <button
                        onClick={() => resetPassword(r)}
                        disabled={resetting === r.id}
                        title="Нууц үгийг утасны дугаар болгож сэргээх"
                        className="text-amber-600 text-xs mr-2 hover:underline disabled:text-gray-300"
                      >
                        {resetting === r.id ? 'Сэргээж байна...' : 'Нууц үг сэргээх'}
                      </button>
                      <button onClick={() => deleteResident(r.id)} className="text-red-400 text-xs hover:underline">Устгах</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visible.length === 0 && (
            <p className="text-gray-400 text-center py-6">Өгөгдөл байхгүй</p>
          )}
        </div>
      )}

      {/* Өр төлөх гэрээ байгуулах цонх */}
      {showAgreement && (
        <CreateDebtAgreementModal
          residents={residents.map(r => ({ id: r.id, name: r.name, apartment: r.apartment, debt: prevOf(r) }))}
          initialResidentId={agreementFor}
          onClose={() => setShowAgreement(false)}
          onCreated={fetchResidents}
        />
      )}
    </div>
  );
}
