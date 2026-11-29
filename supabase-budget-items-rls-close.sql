-- budget_items-ийг апп-ын (anon / authenticated) шууд уншилтаас ХААНА.
-- Supabase SQL editor-т гараар ажиллуулна. Дахин ажиллуулахад аюулгүй.
--
-- Яагаад (2026-11-29):
--   Өмнөх policy «budget_items_select_authenticated ... USING (true)» нь нэвтэрсэн ДУРЫН
--   хэрэглэгчид БҮХ СӨХ-ийн зардлын бүртгэлийг уншуулдаг байв. Банкны хуулгын импортоос хойш
--   зардлын тайлбарт ажилчдын нэр, регистрийн дугаар орно.
--   Оршин суугчийн апп одоо зөвхөн /api/sokh-report-оор (service role, ангиллын нийлбэр,
--   сарын сүүлийн өдрөөс нийтлэгдсэн сар л) хардаг тул шууд унших эрх хэрэггүй.
--   Дарга /api/admin/db (service role)-оор ажилладаг — RLS-д хамаарахгүй.

ALTER TABLE budget_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "budget_items_select_authenticated" ON budget_items;
DROP POLICY IF EXISTS "Allow all budget_items" ON budget_items;

REVOKE ALL ON budget_items FROM anon;
REVOKE ALL ON budget_items FROM authenticated;

-- Шалгах: 0 мөр гарах ёстой (budget_items дээр policy үлдээгүй)
SELECT policyname FROM pg_policies WHERE tablename = 'budget_items';
