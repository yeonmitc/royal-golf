import { sbDelete, sbInsert, sbSelect, sbUpdate } from '../../db/supabaseRest';

export async function getExpenseCategories() {
  const categories = await sbSelect('expense_categories', {
    select: 'id,name',
    orders: [{ column: 'name', ascending: true }],
  });
  return categories || [];
}

export async function createExpenseCategory(name) {
  const rows = await sbInsert('expense_categories', [{ name }], { returning: 'representation' });
  return rows?.[0];
}

export async function getExpenses({ from, to, categoryId } = {}) {
  const filters = [];
  if (from) filters.push({ column: 'expense_date', op: 'gte', value: from });
  if (to) filters.push({ column: 'expense_date', op: 'lte', value: to });
  if (categoryId) filters.push({ column: 'category_id', op: 'eq', value: categoryId });

  const expenses = await sbSelect('expenses', {
    select: `
      *,
      expense_categories (
        id,
        name
      )
    `,
    filters,
    orders: [{ column: 'expense_date', ascending: false }],
  });

  return expenses || [];
}

export async function getExpensesLite({ from, to, categoryId } = {}) {
  const filters = [];
  if (from) filters.push({ column: 'expense_date', op: 'gte', value: from });
  if (to) filters.push({ column: 'expense_date', op: 'lte', value: to });
  if (categoryId) filters.push({ column: 'category_id', op: 'eq', value: categoryId });

  const expenses = await sbSelect('expenses', {
    select: 'id,category_id,amount_php,amount_krw,expense_date',
    filters,
    orders: [{ column: 'expense_date', ascending: false }],
  });

  return expenses || [];
}

export async function createExpense(payload) {
  // payload: { category_id, title, amount_krw, amount_php, amount_cny, method, expense_date, note }
  const rows = await sbInsert('expenses', [payload], { returning: 'representation' });

  const created = rows?.[0];

  return created;
}

export async function updateExpense(id, payload) {
  const rows = await sbUpdate('expenses', payload, {
    filters: [{ column: 'id', op: 'eq', value: id }],
    returning: 'representation',
  });
  return rows?.[0];
}

export async function deleteExpense(id) {
  const [expense] = await sbSelect('expenses', {
    select: 'id,title,expense_date,expense_categories(name)',
    filters: [{ column: 'id', op: 'eq', value: id }],
    limit: 1,
  });
  let paidPeriod = null;
  if (expense?.expense_categories?.name === '직원 월급') {
    const periods = await sbSelect('payroll_paid_periods', {
      select: 'pay_date,period_start,period_end',
      filters: [{ column: 'period_start', op: 'eq', value: expense.expense_date }],
    });
    paidPeriod = periods.find(({ period_start, period_end }) => {
      const range = `${period_start.slice(5).replace('-', '/')}-${period_end.slice(5).replace('-', '/')}`;
      const legacyRange = `${period_start.slice(5).replace('-', '/')} - ${period_end.slice(5).replace('-', '/')}`;
      return expense.title?.startsWith(range) || expense.title?.startsWith(legacyRange);
    });
  }
  await sbDelete('expenses', {
    filters: [{ column: 'id', op: 'eq', value: id }],
  });
  if (paidPeriod) {
    await sbDelete('payroll_paid_periods', {
      filters: [
        { column: 'pay_date', op: 'eq', value: paidPeriod.pay_date },
        { column: 'period_start', op: 'eq', value: paidPeriod.period_start },
        { column: 'period_end', op: 'eq', value: paidPeriod.period_end },
      ],
    });
  }
  return true;
}
