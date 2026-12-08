import { supabaseAdmin } from '@/app/lib/supabase-admin';
import { payerKey } from './payer-key';

// `resident_payer_links` — хуулгын илгээгч → айл (тайлбар: payer-key.ts, supabase-payer-links-migration.sql).
// Хүснэгт үүсээгүй (миграц ажиллаагүй) бол алдаа шидэхгүй: суралцахгүй, хоосон жагсаалт буцаана.

export interface PayerLink { payer_key: string; resident_id: number; ambiguous: boolean; hits: number }

const missingTable = (msg: string | undefined) => /resident_payer_links|PGRST205|42P01|does not exist|schema cache/i.test(msg || '');

export async function loadPayerLinks(sokhId: number): Promise<PayerLink[]> {
  const out: PayerLink[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.from('resident_payer_links')
      .select('payer_key,resident_id,ambiguous,hits').eq('sokh_id', sokhId)
      .order('id', { ascending: true }).range(from, from + 999);
    if (error) {
      if (!missingTable(error.message)) console.error('[payer-links load]', error.message);
      return out;
    }
    out.push(...((data || []) as PayerLink[]));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * Айлд бүртгэгдсэн хуулгын мөрүүдийн илгээгчийг суралцана. Нэг түлхүүр өөр айлд оноогдвол
 * `ambiguous` болгоно (дахин буцаахгүй — QPay-ийн нэгдсэн данс гэх мэт жинхэнэ олон айлын данс).
 */
export async function learnPayerLinks(sokhId: number, items: { payer: string | null | undefined; residentId: number }[]) {
  const byKey = new Map<string, { residentIds: Set<number>; sample: string; n: number }>();
  for (const it of items) {
    const k = payerKey(it.payer);
    if (!k || !it.residentId) continue;
    const g = byKey.get(k.key) || { residentIds: new Set<number>(), sample: String(it.payer).slice(0, 120), n: 0 };
    g.residentIds.add(it.residentId);
    g.n++;
    byKey.set(k.key, g);
  }
  if (!byKey.size) return;

  const keys = [...byKey.keys()];
  const { data: existing, error } = await supabaseAdmin.from('resident_payer_links')
    .select('id,payer_key,resident_id,ambiguous,hits').eq('sokh_id', sokhId).in('payer_key', keys);
  if (error) {
    if (!missingTable(error.message)) console.error('[payer-links learn]', error.message);
    return;
  }
  const ex = new Map(((existing || []) as (PayerLink & { id: number })[]).map(e => [e.payer_key, e]));
  const now = new Date().toISOString();

  for (const [key, g] of byKey) {
    const cur = ex.get(key);
    const ids = [...g.residentIds];
    const conflict = ids.length > 1 || (!!cur && ids.some(id => id !== cur.resident_id));
    if (cur) {
      const { error: e } = await supabaseAdmin.from('resident_payer_links').update({
        ambiguous: cur.ambiguous || conflict, hits: cur.hits + g.n, last_seen_at: now,
      }).eq('id', cur.id);
      if (e) console.error('[payer-links update]', e.message);
    } else {
      const { error: e } = await supabaseAdmin.from('resident_payer_links').insert({
        sokh_id: sokhId, payer_key: key, resident_id: ids[0], ambiguous: conflict,
        hits: g.n, payer_sample: g.sample, last_seen_at: now,
      });
      if (e && !/duplicate|23505/i.test(e.message)) console.error('[payer-links insert]', e.message);
    }
  }
}
