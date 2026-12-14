import { api } from './auth'
import type {
  Category,
  TransactionList,
  Transaction,
  TransactionCreate,
  BankImport,
  StagedTransaction,
  BalanceData,
  MonthlyRevenueData,
  SpendingFlowData,
  SpendingByCategory,
  MonthlyTrend,
  RecentTransaction,
  PeriodBreakdown,
  SalaryConfig,
  SalaryCalculation,
  DiscountData,
  OvertimeEntryData,
  Income,
  IncomeCalculateRequest,
  MonthlyEntry,
  MonthlyEntryCreate,
  MonthlyEntryUpdate,
  MonthlySummary,
  ChartMonth,
  CategoryProgress,
  TransactionsGrouped,
  FixedExpense,
  FixedExpenseCreate,
  InstallmentPurchase,
  InstallmentPurchaseCreate,
  ExpensesChartData,
} from '../types'

// Categories
export const getCategories = () =>
  api.get<Category[]>('/categories/').then((r) => r.data)

export const createCategory = (data: { name: string; type: string; icon?: string }) =>
  api.post<Category>('/categories/', data).then((r) => r.data)

export const deleteCategory = (id: number) =>
  api.delete(`/categories/${id}`)

// Transactions
export const getTransactions = (params: {
  page?: number
  per_page?: number
  start_date?: string
  end_date?: string
  category_id?: number
  type?: string
}) => api.get<TransactionList>('/transactions/', { params }).then((r) => r.data)

export const createTransaction = (data: TransactionCreate) =>
  api.post<Transaction>('/transactions/', data).then((r) => r.data)

export const updateTransaction = (id: number, data: Partial<TransactionCreate>) =>
  api.put<Transaction>(`/transactions/${id}`, data).then((r) => r.data)

export const deleteTransaction = (id: number) =>
  api.delete(`/transactions/${id}`)

// Imports
export const getImports = () =>
  api.get<BankImport[]>('/imports/').then((r) => r.data)

export const uploadFile = (file: File) => {
  const form = new FormData()
  form.append('file', file)
  return api.post<BankImport>('/imports/upload', form).then((r) => r.data)
}

export const processImport = (id: number) =>
  api.post<{ count: number }>(`/imports/${id}/process`).then((r) => r.data)

export const getStagedTransactions = (id: number) =>
  api.get<StagedTransaction[]>(`/imports/${id}/staged`).then((r) => r.data)

export const updateStagedTransactions = (
  id: number,
  updates: { id: number; category_id?: number; accepted?: boolean }[]
) => api.put(`/imports/${id}/staged`, { updates })

export const confirmImport = (id: number) =>
  api
    .post<{ message: string; created: number; skipped_income: number }>(
      `/imports/${id}/confirm`
    )
    .then((r) => r.data)

// Dashboard - New endpoints
export const getBalance = (params: { year?: number; month?: number; start_date?: string; end_date?: string }) =>
  api.get<BalanceData>('/dashboard/balance', { params }).then((r) => r.data)

export const getMonthlyRevenue = (params: { year: number; month?: number }) =>
  api.get<MonthlyRevenueData>('/dashboard/monthly-revenue', { params }).then((r) => r.data)

export const getSpendingFlow = (params: { year: number; month?: number }) =>
  api.get<SpendingFlowData>('/dashboard/spending-flow', { params }).then((r) => r.data)

export const getTopCategories = (params: { year: number; month?: number; limit?: number }) =>
  api.get<SpendingByCategory[]>('/dashboard/top-categories', { params }).then((r) => r.data)

export const getRecentTransactions = (limit?: number) =>
  api.get<RecentTransaction[]>('/dashboard/recent-transactions', { params: { limit } }).then((r) => r.data)

export const getPeriodBreakdown = (params: { type: 'income' | 'expense'; year: number; month?: number }) =>
  api.get<PeriodBreakdown>('/dashboard/period-breakdown', { params }).then((r) => r.data)

// Legacy
export const getSpendingByCategory = (params?: { start_date?: string; end_date?: string }) =>
  api.get<SpendingByCategory[]>('/dashboard/spending-by-category', { params }).then((r) => r.data)

export const getMonthlyTrends = (months?: number) =>
  api.get<MonthlyTrend[]>('/dashboard/monthly-trends', { params: { months } }).then((r) => r.data)

// Salary
export const getSalaryConfig = (params?: { month?: number; year?: number }) =>
  api.get<SalaryConfig | null>('/salary/config', { params }).then((r) => r.data)

export const saveSalaryConfig = (data: {
  base_salary: number
  overtime_hour_rate: number
  meal_allowance?: number
  health_plan_deduction?: number
  dental_plan_deduction?: number
  transport_voucher_enabled?: boolean
  transport_voucher_percent?: number
  fgts_balance?: number
  reference_month?: number | null
  reference_year?: number | null
  coparticipation?: number
}) => api.post<SalaryConfig>('/salary/config', data).then((r) => r.data)

export const updateSalaryConfig = (
  data: {
    base_salary?: number
    overtime_hour_rate?: number
    meal_allowance?: number
    health_plan_deduction?: number
    dental_plan_deduction?: number
    transport_voucher_enabled?: boolean
    transport_voucher_percent?: number
    fgts_balance?: number
    coparticipation?: number
  },
  params?: { month?: number; year?: number },
) => api.put<SalaryConfig>('/salary/config', data, { params }).then((r) => r.data)

export const addDiscount = (data: { name: string; type: string; value: number }) =>
  api.post<DiscountData>('/salary/discounts', data).then((r) => r.data)

export const removeDiscount = (id: number) =>
  api.delete(`/salary/discounts/${id}`)

export const addOvertime = (data: { month: number; year: number; hours: number; rate_percent: number }) =>
  api.post<OvertimeEntryData>('/salary/overtime', data).then((r) => r.data)

export const removeOvertime = (id: number) =>
  api.delete(`/salary/overtime/${id}`)

export const calculateSalary = (params: { month: number; year: number }) =>
  api.get<SalaryCalculation>('/salary/calculate', { params }).then((r) => r.data)

// Incomes
export const calculateIncome = (data: IncomeCalculateRequest) =>
  api.post<Income>('/incomes/calculate', data).then((r) => r.data)

export const launchIncome = (data: IncomeCalculateRequest) =>
  api.post<Income>('/incomes/launch', data).then((r) => r.data)

export const getIncomes = () =>
  api.get<Income[]>('/incomes/').then((r) => r.data)

export const deleteIncome = (id: number) =>
  api.delete(`/incomes/${id}`)

// Monthly Entries (overtime / refund / late / absence)
export const getMonthlyEntries = (params: { month: number; year: number }) =>
  api.get<MonthlyEntry[]>('/monthly-entries/', { params }).then((r) => r.data)

export const createMonthlyEntry = (data: MonthlyEntryCreate) =>
  api.post<MonthlyEntry>('/monthly-entries/', data).then((r) => r.data)

export const updateMonthlyEntry = (id: number, data: MonthlyEntryUpdate) =>
  api.put<MonthlyEntry>(`/monthly-entries/${id}`, data).then((r) => r.data)

export const deleteMonthlyEntry = (id: number) =>
  api.delete(`/monthly-entries/${id}`)

export const getMonthlySummary = (params: { month: number; year: number }) =>
  api.get<MonthlySummary>('/monthly-entries/summary', { params }).then((r) => r.data)

// Dashboard - New endpoints
export const getChart6Months = () =>
  api.get<ChartMonth[]>('/dashboard/chart-6months').then((r) => r.data)

export const getCategoryProgress = (params?: { year?: number; month?: number }) =>
  api.get<CategoryProgress[]>('/dashboard/category-progress', { params }).then((r) => r.data)

export const getTransactionsGrouped = (params?: { year?: number; month?: number; start_date?: string; end_date?: string }) =>
  api.get<TransactionsGrouped>('/dashboard/transactions-grouped', { params }).then((r) => r.data)

// Expenses chart (stacked bar)
export const getExpensesChart = (params: { mode?: string; year?: number; month?: number; week_start?: string }) =>
  api.get<ExpensesChartData>('/dashboard/expenses-chart', { params }).then((r) => r.data)

// Category transactions drill-down
export const getCategoryTransactions = (params: { category_name: string; start_date?: string; end_date?: string; year?: number; month?: number }) =>
  api.get<Transaction[]>('/dashboard/category-transactions', { params }).then((r) => r.data)

// Top categories with date range support
export const getTopCategoriesRange = (params: { start_date?: string; end_date?: string; year?: number; month?: number; limit?: number }) =>
  api.get<SpendingByCategory[]>('/dashboard/top-categories', { params }).then((r) => r.data)

// Fixed Expenses
export const getFixedExpenses = () =>
  api.get<FixedExpense[]>('/fixed-expenses/').then((r) => r.data)

export const createFixedExpense = (data: FixedExpenseCreate) =>
  api.post<FixedExpense>('/fixed-expenses/', data).then((r) => r.data)

export const updateFixedExpense = (id: number, data: Partial<FixedExpenseCreate>) =>
  api.put<FixedExpense>(`/fixed-expenses/${id}`, data).then((r) => r.data)

export const deleteFixedExpense = (id: number) =>
  api.delete(`/fixed-expenses/${id}`)

// Installment Purchases
export const getInstallments = () =>
  api.get<InstallmentPurchase[]>('/installments/').then((r) => r.data)

export const createInstallment = (data: InstallmentPurchaseCreate) =>
  api.post<InstallmentPurchase>('/installments/', data).then((r) => r.data)

export const deleteInstallment = (id: number) =>
  api.delete(`/installments/${id}`)

// Credit Cards
import type {
  CreditCard,
  CreditCardCreate,
  CreditCardUpdate,
  CreditCardExpense,
  CreditCardExpenseCreate,
  CreditCardBillItem,
  CreditCardMonthSummary,
  CreditCardDailySpend,
  CreditCardByType,
  CreditCardImportPreviewItem,
} from '../types'

export const getCreditCards = () =>
  api.get<CreditCard[]>('/credit-cards/cards').then((r) => r.data)

export const createCreditCard = (data: CreditCardCreate) =>
  api.post<CreditCard>('/credit-cards/cards', data).then((r) => r.data)

export const updateCreditCard = (id: number, data: CreditCardUpdate) =>
  api.put<CreditCard>(`/credit-cards/cards/${id}`, data).then((r) => r.data)

export const deleteCreditCard = (id: number) =>
  api.delete(`/credit-cards/cards/${id}`)

export const createCreditCardExpense = (data: CreditCardExpenseCreate) =>
  api.post<CreditCardExpense>('/credit-cards/expenses', data).then((r) => r.data)

export const listCreditCardExpenses = (params?: { card_id?: number }) =>
  api.get<CreditCardExpense[]>('/credit-cards/expenses', { params }).then((r) => r.data)

export const updateCreditCardExpense = (id: number, data: Partial<CreditCardExpenseCreate>) =>
  api.put<CreditCardExpense>(`/credit-cards/expenses/${id}`, data).then((r) => r.data)

export const deleteCreditCardExpense = (id: number) =>
  api.delete(`/credit-cards/expenses/${id}`)

export const refundCreditCardExpense = (id: number) =>
  api.post<CreditCardExpense>(`/credit-cards/expenses/${id}/refund`).then((r) => r.data)

export const unrefundCreditCardExpense = (id: number) =>
  api.post<CreditCardExpense>(`/credit-cards/expenses/${id}/unrefund`).then((r) => r.data)

export const anticipateInstallment = (
  installmentId: number,
  data: { target_month: number; target_year: number },
) => api.post(`/credit-cards/installments/${installmentId}/anticipate`, data).then((r) => r.data)

export const getCreditCardBillMonths = (year: number) =>
  api
    .get<CreditCardMonthSummary[]>('/credit-cards/bills/months', { params: { year } })
    .then((r) => r.data)

export const getCreditCardBill = (year: number, month: number) =>
  api.get<CreditCardBillItem[]>(`/credit-cards/bills/${year}/${month}`).then((r) => r.data)

export const getCreditCardSubscriptions = () =>
  api.get<CreditCardExpense[]>('/credit-cards/subscriptions').then((r) => r.data)

export const getCreditCardByCategory = (params: { year: number; month?: number }) =>
  api
    .get<{ category_name: string; category_icon: string | null; total: number }[]>(
      '/credit-cards/analytics/by-category',
      { params },
    )
    .then((r) => r.data)

export const getCreditCardByType = (year: number) =>
  api.get<CreditCardByType>('/credit-cards/analytics/by-type', { params: { year } }).then((r) => r.data)

export const getCreditCardDailySpend = (year: number, month: number) =>
  api
    .get<CreditCardDailySpend[]>(`/credit-cards/analytics/daily/${year}/${month}`)
    .then((r) => r.data)

export const importCreditCardPdf = (cardId: number, file: File) => {
  const form = new FormData()
  form.append('file', file)
  return api
    .post<{ items: CreditCardImportPreviewItem[]; card_id: number }>(
      `/credit-cards/import-pdf/parse?card_id=${cardId}`,
      form,
    )
    .then((r) => r.data)
}

export const bulkCreateCreditCardExpenses = (data: {
  credit_card_id: number
  items: {
    description: string
    amount: number
    purchase_date: string
    category_id?: number | null
    installment_count?: number
  }[]
}) => api.post<CreditCardExpense[]>('/credit-cards/expenses/bulk', data).then((r) => r.data)

// JSON Import
export interface JsonImportResult {
  created: number
  skipped: number
  errors: string[]
  warnings: string[]
}

export const importTransactionsJson = (transactions: Record<string, unknown>[]) =>
  api.post<JsonImportResult>('/transactions/import-json', { transactions }).then((r) => r.data)
