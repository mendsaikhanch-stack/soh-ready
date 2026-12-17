// СӨХ тус бүрийн бүртгэлийн нэмэлт дүрэм. Бүртгүүлэх хуудас, сервер хоёулаа эндээс уншина.

/** Нэг тоотод НЭГ л аппын бүртгэл (ICTown #2694 — 12-12; Хос сувд #2707 — 12-17: байр андуурвал тоот андуурагдана). */
export const ONE_ACCOUNT_PER_UNIT_SOKHS: readonly number[] = [2694, 2707];

/** Бүртгүүлэхдээ эзэмшлийн төрөл, машины дугаар (эсвэл «машингүй») заавал (Хос сувд #2707 — 12-17). */
export const FULL_PROFILE_SOKHS: readonly number[] = [2707];

export const RESIDENT_TYPES = ['owner', 'tenant', 'family'] as const;
export type ResidentType = typeof RESIDENT_TYPES[number];
export const RESIDENT_TYPE_LABELS: Record<ResidentType, string> = {
  owner: 'Өмчлөгч (эзэн)',
  tenant: 'Түрээслэгч',
  family: 'Эзний гэр бүлийн гишүүн',
};

const LATIN_TO_CYR: Record<string, string> = {
  A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', O: 'О', P: 'Р', C: 'С', T: 'Т', Y: 'У', X: 'Х',
};

/** «1234 уба», «1234-УБА» → «1234УБА». Монгол дугаар: 4 цифр + 2–3 кирилл үсэг. Буруу бол null. */
export function normalizePlate(input: unknown): string | null {
  const v = String(input ?? '')
    .toUpperCase()
    .replace(/[\s\-.]/g, '')
    .replace(/[A-Z]/g, (ch) => LATIN_TO_CYR[ch] ?? ch);
  return /^\d{4}[А-ЯЁӨҮ]{2,3}$/.test(v) ? v : null;
}

/** Таслалаар тусгаарласан 1–3 дугаар. Аль нэг нь буруу бол null. */
export function parsePlates(input: unknown): string[] | null {
  const parts = String(input ?? '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 1 || parts.length > 3) return null;
  const out = parts.map(normalizePlate);
  return out.every(Boolean) ? [...new Set(out as string[])] : null;
}
