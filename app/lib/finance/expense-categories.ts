// СӨХ-ийн зардлын ангилал — санхүүгийн хуудас, банкны хуулгын импорт, тайлангуудад нэг жагсаалт.
//
// `si` (НДШ төлөлт) ба `tax` (татвар төлөлт) нь албан тайланд (НД-7/8, ТТ-11, ТТ-02) тулгахад
// тусад нь хэрэгтэй. `transfer` — өөрийн данс хоорондын шилжүүлэг: зардал БИШ, импортод алгасна.

export interface ExpenseCategory { value: string; label: string; icon: string; color: string }

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  { value: 'cleaning', label: 'Цэвэрлэгээ', icon: '🧹', color: '#3B82F6' },
  { value: 'elevator', label: 'Лифт', icon: '🛗', color: '#8B5CF6' },
  { value: 'security', label: 'Харуул', icon: '💂', color: '#EF4444' },
  { value: 'repair', label: 'Засвар', icon: '🔧', color: '#F59E0B' },
  { value: 'electricity', label: 'Цахилгаан', icon: '⚡', color: '#10B981' },
  { value: 'water', label: 'Ус', icon: '💧', color: '#06B6D4' },
  { value: 'heating', label: 'Дулаан', icon: '🔥', color: '#F97316' },
  { value: 'garden', label: 'Тохижилт', icon: '🌳', color: '#22C55E' },
  { value: 'reserve', label: 'Нөөц сан', icon: '🏦', color: '#6366F1' },
  { value: 'insurance', label: 'Даатгал', icon: '🛡', color: '#EC4899' },
  { value: 'salary', label: 'Цалин', icon: '👷', color: '#0EA5E9' },
  // Хувь хүнд олгосон гэрээт ажлын хөлс — ХХОАТ суутгах үүрэгтэй тул цалингаас тусад нь
  { value: 'contract', label: 'Гэрээт ажлын хөлс', icon: '🤝', color: '#0891B2' },
  { value: 'si', label: 'НДШ төлөлт', icon: '🧾', color: '#0369A1' },
  { value: 'tax', label: 'Татвар төлөлт', icon: '🏛', color: '#B45309' },
  { value: 'garbage', label: 'Хог ачуулалт', icon: '🗑', color: '#78716C' },
  { value: 'supplies', label: 'Материал, хэрэгсэл', icon: '🧰', color: '#A16207' },
  { value: 'bank_fee', label: 'Банкны шимтгэл', icon: '🏧', color: '#64748B' },
  { value: 'sms', label: 'Мсж / мэдэгдэл', icon: '💬', color: '#0D9488' },
  { value: 'software', label: 'Програм хангамж', icon: '💻', color: '#7C3AED' },
  { value: 'other', label: 'Бусад', icon: '📋', color: '#9CA3AF' },
];

/** Импортод зардал биш гэж алгасах «ангилал» */
export const TRANSFER = 'transfer';

export const getExpenseCategory = (c: string) =>
  EXPENSE_CATEGORIES.find((o) => o.value === c) || EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];

// Дараалал чухал: эхний тохирсон дүрэм ялна. Тодорхой (НДШ, татвар, шимтгэл) нь ерөнхийгөөсөө өмнө.
const RULES: [string, RegExp][] = [
  [TRANSFER, /өөрийн\s*данс|данс\s*хооронд|хадгаламж(ийн)?\s*данс|own\s*account/i],
  // QPay-ийн гүйлгээний шимтгэл («... TRX: 343.80 ₮», хүлээн авагч ККТТ)
  ['bank_fee', /шимтгэл.*(ibank|банк|гүйлгээ)|гүйлгээний\s*шимтгэл|\bfee\b|дансны\s*хураамж|\bTRX:\s*[\d.,]+|^ККТТ\b/i],
  ['si', /ндш|нийгмийн\s*даатгал|н\.?д\.?\s*шимтгэл|ndaatgal|ndsh/i],
  ['tax', /татвар|ххоат|ааноат|нөат|\btax\b/i],
  ['salary', /цалин|salary|урамшуулал|олговор|ээлжийн\s*амралт/i],
  ['electricity', /цахилгаан|эрчим\s*хүч|\bцтс\b|\bцэх\b|ubedn/i],
  ['heating', /дулаан|\bдс\b|ubds|халаалт/i],
  ['water', /\bус\b|усны|усуг|usug|ус\s*суваг/i],
  ['garbage', /хог|garbage/i],
  ['elevator', /лифт|elevator|өргөгч/i],
  ['security', /харуул|хамгаалалт|камер|cctv|домофон/i],
  ['software', /хотол|khotol|програм|software|биндэр|binder/i],
  ['sms', /мсж|мессеж|\bsms\b/i],
  ['insurance', /даатгал/i],
  ['cleaning', /цэвэрлэгээ|цэвэрлэгч/i],
  // Хувь хүнд хийлгэсэн ажлын хөлс, гүйцэтгэлийн төлбөр
  ['contract', /гүйцэтгэл|ажлын\s*хөлс|\bхөлс\b|боловсруулалт.*хөлс/i],
  ['repair', /засвар|сантехник|гагнуур|будаг|угсралт|хоолой/i],
  ['garden', /тохижилт|зүлэг|цэцэг|мод\s*тарих/i],
  // Худалдан авалт: «... авав», QPay-ээр дэлгүүрээс
  ['supplies', /материал|хор\b|принтер|шуудай|бараа|хэрэгсэл|бодис|чийдэн|гэрэл|цаас|бичиг\s*хэрэг|авав|худалдан\s*ав|дэвсгэр|шүүр|^qpay\b.*charge/i],
];

/** Гүйлгээний утга + хүлээн авагчийн нэр (+ данс)-аар ангилна. Таниагүй бол null. */
export function guessExpenseCategory(memo: string, counterparty = '', account = ''): string | null {
  if (/^fee$/i.test(account.trim()) || /^ккт/i.test(counterparty.trim())) return 'bank_fee';
  const text = `${memo} ${counterparty}`;
  for (const [cat, re] of RULES) if (re.test(text)) return cat;
  return null;
}
