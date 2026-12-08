-- Банкны хуулгын илгээгч (харьцсан данс) → айл: суралцсан холбоос
--
-- Яагаад: СӨХ-ийн дансны QR-аар төлсөн гүйлгээний утга «QPAY 2000007… КЮ-ПЕЙ ДАНС» гэх мэт
-- тоотгүй ирдэг тул дарга хуулга бүрт гараар айл сонгож байв (ICTown 2026-12). Хуулга
-- импортлоход айлд бүртгэгдсэн мөр бүрийн илгээгчийн дансыг энд хадгалж, дараагийн хуулгад
-- тэр данснаас ирсэн гүйлгээг автоматаар таньна.
--
--   payer_key  'acc:<дансны сүүлийн 10 орон>' — автоматаар оноох эрхтэй
--              'name:<нэр>'                    — зөвхөн санал болгоно (нэр давхцдаг)
--   ambiguous  нэг түлхүүр хоёр өөр айлд оноогдсон (QPay/ПОС-ын нэгдсэн данс, гэр бүл) → ашиглахгүй
--
-- Аюулгүй байдал: RLS = бүгдийг хаана, бодлого алга. Унших/бичих зөвхөн service role-оор
-- (/api/admin/payer-links, /api/admin/payments/import). /api/admin/db proxy-д НЭМЭХГҮЙ.
--
-- Одоогийн хүснэгтэд ALTER ХИЙХГҮЙ. Гараар: Supabase → SQL Editor. Дахин ажиллуулахад аюулгүй.
-- Ажиллуулаагүй байхад апп унахгүй — зүгээр суралцахгүй.

CREATE TABLE IF NOT EXISTS resident_payer_links (
  id           BIGSERIAL PRIMARY KEY,
  sokh_id      BIGINT NOT NULL REFERENCES sokh_organizations(id) ON DELETE CASCADE,
  payer_key    TEXT NOT NULL CHECK (payer_key ~ '^(acc|name):.+'),
  resident_id  BIGINT NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  ambiguous    BOOLEAN NOT NULL DEFAULT false,
  hits         INT NOT NULL DEFAULT 1,
  payer_sample TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (sokh_id, payer_key)
);

CREATE INDEX IF NOT EXISTS resident_payer_links_resident_idx ON resident_payer_links (resident_id);

ALTER TABLE resident_payer_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON resident_payer_links FROM anon, authenticated;

-- ШАЛГАХ: SELECT count(*) FROM resident_payer_links;  → 0 (алдаагүй бол бэлэн)
