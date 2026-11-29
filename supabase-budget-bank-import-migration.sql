-- Банкны хуулгын ЗАРЛАГЫГ зардлын бүртгэлд (budget_items) автоматаар оруулах.
-- Supabase SQL editor-т гараар ажиллуулна. Дахин ажиллуулахад аюулгүй.
--
-- И-биллинг ▸ Төлөлт оруулах хэсэгт хуулга оруулахад орлого нь айлуудад, зарлага нь
-- энд ангиллаараа орно. external_ref-ээр нэг гүйлгээ хоёр удаа орохгүй.

ALTER TABLE budget_items ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE budget_items ADD COLUMN IF NOT EXISTS external_ref TEXT;      -- 'bank-exp:<гүйлгээний дугаар | огноо:дүн:утга>'
ALTER TABLE budget_items ADD COLUMN IF NOT EXISTS source TEXT;            -- 'manual' | 'bank_statement' | 'payroll'
ALTER TABLE budget_items ADD COLUMN IF NOT EXISTS paid_on DATE;           -- гүйлгээний огноо (month/year-аас нарийн)
ALTER TABLE budget_items ADD COLUMN IF NOT EXISTS counterparty TEXT;      -- хүлээн авагчийн нэр (хуулгын «Дансны нэр»)
ALTER TABLE budget_items ADD COLUMN IF NOT EXISTS counterparty_account TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_budget_items_external_ref
  ON budget_items (sokh_id, external_ref) WHERE external_ref IS NOT NULL;
