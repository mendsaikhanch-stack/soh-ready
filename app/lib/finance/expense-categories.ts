// СӨХ-ийн зардлын ангилал — санхүүгийн хуудас, банкны хуулгын импорт, тайлангуудад нэг жагсаалт.
//
// Ангилах зарчим (Аманхуурын даргын санал, 2026-11-29): зардлыг ажлын ТӨРЛӨӨР биш МӨН ЧАНАРААР нь.
//   - Хүнд олгосон хөлс (цэвэрлэгч, жижүүр, засварчин, гүйцэтгэлийн хөлс) → «Цалин, хөдөлмөрийн хөлс».
//     Өмнө нь «цэвэрлэгээ үйлчилгээний гүйцэтгэл» → Цэвэрлэгээ болж, цэвэрлэгээний зардал хөөрөгдсөн.
//   - Худалдан авсан бараа → ЗОРИУЛАЛТААР: саван, шүүр → цэвэрлэгээний материал; гэрэл, реле →
//     засвар, сэлбэг; хор, цаас → удирдлага, бичиг хэрэг.
//   - Компанийн үйлчилгээ → үйлчилгээгээр нь (лифт, хог, цахилгаан…).
//   - Тодорхойгүй бол таамаглахгүй (null) — дарга сонгоно.
//
// `si` (НДШ) ба `tax` нь албан тайланд (НД-7/8, ТТ-11, ТТ-02) тусад нь хэрэгтэй.
// `transfer` — өөрийн данс хоорондын шилжүүлэг: зардал БИШ, импортод алгасна.

export interface ExpenseCategory { value: string; label: string; icon: string; color: string }

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  { value: 'salary', label: 'Цалин, хөдөлмөрийн хөлс', icon: '👷', color: '#0EA5E9' },
  { value: 'contract', label: 'Гэрээт ажлын хөлс', icon: '🤝', color: '#0891B2' },
  { value: 'si', label: 'НДШ төлөлт', icon: '🧾', color: '#0369A1' },
  { value: 'tax', label: 'Татвар төлөлт', icon: '🏛', color: '#B45309' },
  { value: 'cleaning', label: 'Цэвэрлэгээний материал', icon: '🧹', color: '#3B82F6' },
  { value: 'repair', label: 'Засвар, сэлбэг', icon: '🔧', color: '#F59E0B' },
  { value: 'elevator', label: 'Лифт', icon: '🛗', color: '#8B5CF6' },
  { value: 'garbage', label: 'Хог ачуулалт', icon: '🗑', color: '#78716C' },
  { value: 'electricity', label: 'Цахилгаан', icon: '⚡', color: '#10B981' },
  { value: 'water', label: 'Ус', icon: '💧', color: '#06B6D4' },
  { value: 'heating', label: 'Дулаан', icon: '🔥', color: '#F97316' },
  { value: 'security', label: 'Харуул, хамгаалалт', icon: '💂', color: '#EF4444' },
  { value: 'admin', label: 'Удирдлага, бичиг хэрэг', icon: '🗂', color: '#475569' },
  { value: 'software', label: 'Програм хангамж', icon: '💻', color: '#7C3AED' },
  { value: 'sms', label: 'Мсж / мэдэгдэл', icon: '💬', color: '#0D9488' },
  { value: 'bank_fee', label: 'Банкны шимтгэл', icon: '🏧', color: '#64748B' },
  { value: 'garden', label: 'Тохижилт', icon: '🌳', color: '#22C55E' },
  { value: 'insurance', label: 'Даатгал', icon: '🛡', color: '#EC4899' },
  { value: 'reserve', label: 'Нөөц сан', icon: '🏦', color: '#6366F1' },
  // Хуучин ерөнхий ангилал — гараар л сонгоно, автомат ангилагч ашиглахгүй
  { value: 'supplies', label: 'Бусад бараа, материал', icon: '🧰', color: '#A16207' },
  { value: 'other', label: 'Бусад', icon: '📋', color: '#9CA3AF' },
];

/** Хураамжаас бусад орлого (budget_items type='income'). `*_income` нь isIncomeItem-д танигдана. */
export const INCOME_CATEGORIES: ExpenseCategory[] = [
  { value: 'parking_income', label: 'Зогсоол, гаражийн орлого', icon: '🚗', color: '#10B981' },
  { value: 'rent_income', label: 'Түрээсийн орлого', icon: '🏢', color: '#059669' },
  { value: 'other_income', label: 'Бусад орлого', icon: '💵', color: '#16A34A' },
];

/** Айлтай тулгагдаагүй орлогын төрлийг утгаас нь таамаглана (зогсоол, түрээс). Таниагүй бол null. */
export function guessIncomeCategory(memo: string): string | null {
  if (/зогсоол|zogsool|граж|граш|гараж|garaj|graj|garage|parking/i.test(memo)) return 'parking_income';
  if (/түрээс|turees|rent/i.test(memo)) return 'rent_income';
  return null;
}

/** Импортод зардал биш гэж алгасах «ангилал» */
export const TRANSFER = 'transfer';

// JS-ийн \b нь зөвхөн латин үсгийг таньдаг — «гаргуулсны хөлс»-д \bхөлс\b таардаггүй байв.
// Бүх дүрмийн \b-г Юникод үсэг/тоонд суурилсан заагаар солино.
const UB = String.raw`(?:(?<![\p{L}\p{N}])(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])(?![\p{L}\p{N}]))`;
const rx = (re: RegExp) => new RegExp(re.source.replace(/\\b/g, UB), re.flags.includes('u') ? re.flags : `${re.flags}u`);

export const getExpenseCategory = (c: string) =>
  EXPENSE_CATEGORIES.find((o) => o.value === c) || EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];

const COMPANY_RE = /\b(ХХК|ХК|ТӨҮГ|ОНӨААТҮГ|ТӨХК|ТББ|ХЗХ|ББСБ|LLC|INC|CO\.?)\b|банк|хоршоо|сөх|компани|групп|сервис|трейд|корпораци|газар|алба|төв\b|сан\b|daatgal|даатгал/i;

/** Хүлээн авагч хувь хүн үү (компани/байгууллага биш). Регистрийн дугаар («рд:БГ08…») байвал мөн хувь хүн. */
export function isPerson(counterparty: string, memo = ''): boolean {
  const c = counterparty.trim();
  if (RD_RX.test(memo)) return true;
  if (!c || COMPANY_RX.test(c) || /^ккт/i.test(c)) return false;
  // «АРАЙЛЫМ ХУАНТАЙ», «Б.ДОРЖ» — 1–3 үг, тоо агуулаагүй
  return /^[А-ЯЁӨҮа-яёөүA-Za-z.\- ]+$/.test(c) && c.split(/\s+/).length <= 3;
}

// Дараалал чухал: эхний тохирсон дүрэм ялна.
const FIXED: [string, RegExp][] = [
  [TRANSFER, /өөрийн\s*данс|данс\s*хооронд|хадгаламж(ийн)?\s*данс|own\s*account/i],
  // Банк, QPay-ийн шимтгэл («... TRX: 343.80 ₮», хүлээн авагч ККТТ)
  // Төрийн банкны и-биллингийн үйлчилгээний шимтгэл («... 248 ширхэг үйлчилгээний ...»)
  ['bank_fee', /ширхэг\s*үйлчилгээ|и-?биллинг.*(шимтгэл|үйлчилгээ)|шимтгэл.*(ibank|банк|гүйлгээ)|гүйлгээний\s*шимтгэл|\bfee\b|дансны\s*хураамж|\bTRX:\s*[\d.,]+/i],
  ['si', /ндш|нийгмийн\s*даатгал|н\.?д\.?\s*шимтгэл|ndaatgal|ndsh/i],
  ['tax', /татвар|ххоат|ааноат|нөат|\btax\b/i],
  ['salary', /цалин|salary|урамшуулал|ээлжийн\s*амралт|тэтгэмж/i],
];

/** Хүнд олгосон хөдөлмөрийн хөлсийг илэрхийлэх үг */
const LABOR_RE = /гүйцэтгэл|ажлын\s*хөлс|\bхөлс\b|хөлсөнд|ажилласан|хоногийн\s*ажил|үйлчилгээний\s*төлбөр/i;

// Үйлчилгээ (компани эсвэл тодорхой төлбөр)
const SERVICES: [string, RegExp][] = [
  ['elevator', /лифт|elevator|өргөгч/i],
  ['garbage', /хог(ны)?\s*(төлбөр|ачуулалт|тээвэр|ачилт)|хог\s*ачуул|garbage/i],
  ['electricity', /цахилгаан(ы)?\s*(төлбөр|эрчим)|эрчим\s*хүч|\bцтс\b|\bцэх\b|ubedn/i],
  ['heating', /дулаан(ы)?\s*(төлбөр)?|\bдс\b|ubds|халаалт/i],
  ['water', /усны\s*төлбөр|\bусуг\b|usug|ус\s*суваг|ус\s*хангамж/i],
  ['security', /харуул|хамгаалалт|камер|cctv|домофон/i],
  ['software', /хотол|khotol|програм|software|биндэр|binder|интернэт|internet/i],
  ['sms', /мсж|мессеж|\bsms\b/i],
  ['insurance', /даатгал/i],
];

// Бараа — зориулалтаар. Засварын сэлбэг цэвэрлэгээний материалаас ӨМНӨ («гэрэл, бээлий» → засвар).
const GOODS: [string, RegExp][] = [
  ['admin', /принтер|\bхор\b|хор\s*цэнэг|цаас|бичиг\s*хэрэг|хавтас|тамга|албан\s*бичиг|канцеляр|үзэг|утасны\s*нэгж|нэгж\s*цэнэг|цэнэглэлт|наалт|самбар|хувилах/i],
  ['repair', /гэрэл|чийдэн|реле|мэдрэгч|залгуур|утас\s*кабель|кабель|унтраалга|төмөр|хаалт|хаалга|цоож|хоолой|крант|сантехник|будаг|цемент|засвар|сэлбэг|гагнуур|угсралт|шил\b|шилэг|хүрээ|\bшон\b|боолт|тэлэгч|хөөс|холигч|цорго|батерей/i],
  ['cleaning', /саван|угаалгын|бодис|\bшүүр|шуудай|дорож|хивс|хогийн\s*уут|уут\b|бээлий|алчуур|дэвсгэр|модны\s*үртэс|үртэс|хүрз|шал\s*арчих|арчуур|ариутгал|цэвэрлэгээний\s*материал|хими/i],
  ['garden', /тохижилт|зүлэг|цэцэг|мод\s*тарих|суулгац|тоглоомын\s*талбай/i],
];

// Кирилл үгийн заагтай болгон нэг удаа хөрвүүлнэ
const compile = (l: [string, RegExp][]) => l.map(([c, re]) => [c, rx(re)] as [string, RegExp]);
const FIXED_RX = compile(FIXED), SERVICES_RX = compile(SERVICES), GOODS_RX = compile(GOODS);
const COMPANY_RX = rx(COMPANY_RE), LABOR_RX = rx(LABOR_RE);
const RD_RX = rx(/\bрд\s*[:.]?\s*[А-ЯЁӨҮ]{2}\d{8}\b/i);

/**
 * Гүйлгээний утга + хүлээн авагчийн нэр (+ данс)-аар ангилна. Таниагүй бол null — дарга сонгоно.
 */
export function guessExpenseCategory(memo: string, counterparty = '', account = ''): string | null {
  if (/^fee$/i.test(account.trim()) || /^ккт/i.test(counterparty.trim())) return 'bank_fee';
  const text = `${memo} ${counterparty}`;
  for (const [cat, re] of FIXED_RX) if (re.test(text)) return cat;

  const person = isPerson(counterparty, memo);
  // Хувь хүнд олгосон хөлс — ажлын төрлөөс үл хамааран хөдөлмөрийн хөлс (цэвэрлэгээ, засвар БИШ)
  if (person && LABOR_RX.test(memo)) return 'salary';

  for (const [cat, re] of SERVICES_RX) if (re.test(memo) || (!person && re.test(counterparty))) return cat;
  for (const [cat, re] of GOODS_RX) if (re.test(memo)) return cat;
  // «… цэвэрлэгээ» гэх мэт үйлчилгээ компаниас
  if (!person && /цэвэрлэгээ/i.test(memo)) return 'cleaning';
  return null;
}
