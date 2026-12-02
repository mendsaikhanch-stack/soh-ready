import { test } from 'node:test';
import assert from 'node:assert/strict';

test('accruedPayrollItems: олгоогүй цалин зардалд орно, олгосон нь орохгүй, удирдлага → admin', async () => {
  const { accruedPayrollItems, payrollCategory } = await import('../app/lib/finance/accrued-payroll.ts');
  const items = accruedPayrollItems([
    { id: 1, staff_name: 'Дарга', role: 'director', year: 2026, month: 3, base_salary: 792000, bonus: 0, si_employer: 0, status: 'draft' },
    { id: 2, staff_name: 'Цэвэрлэгч', role: 'janitor', year: 2026, month: 3, base_salary: '1500000', bonus: 100000, si_employer: 187500, status: 'draft' },
    { id: 3, staff_name: 'Харуул', role: 'security', year: 2026, month: 3, base_salary: 900000, status: 'paid' },
  ]);
  assert.equal(items.length, 2);
  assert.deepEqual([items[0].id, items[0].category, items[0].amount, items[0].month], [-1, 'admin', 792000, 3]);
  assert.deepEqual([items[1].category, items[1].amount], ['salary', 1787500]);
  assert.equal(payrollCategory('manager'), 'admin');
  assert.equal(payrollCategory(null), 'salary');
});
