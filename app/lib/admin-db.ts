// Admin DB client — /api/admin/db proxy-гаар дамжуулж service_role ашиглана.
// Admin page-ууд supabase.from() биш энийг ашиглана.

type DbValue = string | number | boolean | null;

interface QueryParams {
  select?: string;
  eq?: Record<string, DbValue>;
  in?: Record<string, DbValue[]>;
  not?: Record<string, DbValue>;
  gte?: Record<string, DbValue>;
  lte?: Record<string, DbValue>;
  order?: { column: string; ascending?: boolean }[];
  limit?: number;
  /** [from, to] — PostgREST нэг удаад ≤1000 мөр буцаадаг тул хуудаслан уншихад */
  range?: [number, number];
  single?: boolean;
  count?: boolean;
  data?: Record<string, unknown> | Record<string, unknown>[];
}

// Төрөлгүй supabase client (app/lib/supabase)-тэй адил: select → any[],
// single() → any. supabase.from()-оос шилжүүлсэн код cast-гүй ажиллана.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Rows = any[];
type Row = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

interface QueryResult<T = Row> {
  data: T;
  error: string | null;
  count?: number;
}

// Даргын панел (/admin) дээрээс явсан хүсэлтийг сервер ЗӨВХӨН admin сешнээр
// шийднэ. Эс бөгөөс ижил хөтчид superadmin cookie байвал түүнийг нь сонгож,
// СӨХ-ийн хязгаарлалтгүйгээр өөр СӨХ-ийн өгөгдөл уншиж/бичих боломжтой болдог.
function scopeHeader(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const p = window.location.pathname;
  return p === '/admin' || p.startsWith('/admin/') ? { 'x-admin-scope': 'admin' } : {};
}

async function adminQuery(table: string, action: string, params?: QueryParams): Promise<QueryResult> {
  try {
    const res = await fetch('/api/admin/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...scopeHeader() },
      body: JSON.stringify({ table, action, params }),
    });
    const result = await res.json();
    if (!res.ok) {
      return { data: null, error: result.error || 'Request failed' };
    }
    return { data: result.data, error: null, count: result.count };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

// supabase.from() шиг interface
export function adminFrom(table: string) {
  return {
    // { count: 'exact', head: true } — supabase-тэй адил зөвхөн тоог буцаана
    select: (columns?: string, opts?: { count?: 'exact'; head?: boolean }) =>
      new AdminQueryBuilder(table, 'select', { select: columns, count: opts?.count === 'exact' || undefined }),
    insert: (data: Record<string, unknown> | Record<string, unknown>[]) => adminQuery(table, 'insert', { data: data as Record<string, unknown>[] }),
    upsert: (data: Record<string, unknown> | Record<string, unknown>[]) => adminQuery(table, 'upsert', { data: data as Record<string, unknown>[] }),
    update: (data: Record<string, unknown>) => new AdminUpdateBuilder(table, data),
    delete: () => new AdminDeleteBuilder(table),
  };
}

class AdminQueryBuilder<T = Rows> {
  private table: string;
  private params: QueryParams;

  constructor(table: string, _action: string, params: QueryParams = {}) {
    this.table = table;
    this.params = params;
  }

  eq(column: string, value: DbValue) {
    this.params.eq = { ...this.params.eq, [column]: value };
    return this;
  }

  in(column: string, values: DbValue[]) {
    this.params.in = { ...this.params.in, [column]: values };
    return this;
  }

  not(column: string, _operator: string, value: DbValue) {
    this.params.not = { ...this.params.not, [column]: value };
    return this;
  }

  gte(column: string, value: DbValue) {
    this.params.gte = { ...this.params.gte, [column]: value };
    return this;
  }

  lte(column: string, value: DbValue) {
    this.params.lte = { ...this.params.lte, [column]: value };
    return this;
  }

  // Дараалан дуудвал (.order('year').order('month')) бүгд хэрэгжинэ
  order(column: string, opts?: { ascending?: boolean }) {
    this.params.order = [...(this.params.order || []), { column, ascending: opts?.ascending }];
    return this;
  }

  limit(n: number) {
    this.params.limit = n;
    return this;
  }

  range(from: number, to: number) {
    this.params.range = [from, to];
    return this;
  }

  single(): AdminQueryBuilder<Row> {
    this.params.single = true;
    return this as AdminQueryBuilder<Row>;
  }

  async then(resolve: (value: QueryResult<T>) => void, reject?: (reason: unknown) => void) {
    try {
      const result = await adminQuery(this.table, 'select', this.params);
      resolve(result as QueryResult<T>);
    } catch (err) {
      if (reject) reject(err);
    }
  }
}

class AdminUpdateBuilder {
  private table: string;
  private data: Record<string, unknown>;
  private params: QueryParams = {};

  constructor(table: string, data: Record<string, unknown>) {
    this.table = table;
    this.data = data;
  }

  eq(column: string, value: DbValue) {
    this.params.eq = { ...this.params.eq, [column]: value };
    return this;
  }

  async then(resolve: (value: QueryResult) => void, reject?: (reason: unknown) => void) {
    try {
      const result = await adminQuery(this.table, 'update', { data: this.data, ...this.params });
      resolve(result);
    } catch (err) {
      if (reject) reject(err);
    }
  }
}

class AdminDeleteBuilder {
  private table: string;
  private params: QueryParams = {};

  constructor(table: string) {
    this.table = table;
  }

  eq(column: string, value: DbValue) {
    this.params.eq = { ...this.params.eq, [column]: value };
    return this;
  }

  async then(resolve: (value: QueryResult) => void, reject?: (reason: unknown) => void) {
    try {
      const result = await adminQuery(this.table, 'delete', this.params);
      resolve(result);
    } catch (err) {
      if (reject) reject(err);
    }
  }
}

/**
 * Бүх мөрийг хуудаслан уншина. PostgREST нэг удаад ≤1000 мөр буцаадаг тул
 * төлбөр, нэхэмжлэх зэрэг хурдан өсдөг хүснэгтийг шууд уншвал чимээгүй дутна.
 * build нь ТОГТВОРТОЙ эрэмбэтэй (жишээ нь .order('id')) query буцаах ёстой.
 */
export async function adminSelectAll<T = Row>(
  build: () => AdminQueryBuilder,
): Promise<{ data: T[]; error: string | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) return { data: out, error };
    const rows = ((data as unknown) as T[]) || [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return { data: out, error: null };
}
