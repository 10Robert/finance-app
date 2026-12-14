import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCategories,
  getFixedExpenses,
  createFixedExpense,
  updateFixedExpense,
  deleteFixedExpense,
} from '../api/client'
import type { FixedExpense, FixedExpenseCreate } from '../types'
import { Modal } from '../pages/creditcards/shared'
import { useToast, useConfirm } from './feedback'
import { extractError } from '../utils/errors'

const pad = (n: number) => String(n).padStart(2, '0')

const fmt = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

const fmtMonth = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' })

const inputClass =
  'w-full bg-bg border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent'

interface FormState {
  description: string
  amount: string
  categoryId: string
  dayOfMonth: string
  isPermanent: boolean
  startDate: string
  endDate: string
}

function emptyForm(): FormState {
  const now = new Date()
  return {
    description: '',
    amount: '',
    categoryId: '',
    dayOfMonth: '1',
    isPermanent: true,
    startDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
    endDate: '',
  }
}

function formFromExpense(fe: FixedExpense): FormState {
  return {
    description: fe.description,
    amount: String(Number(fe.amount)),
    categoryId: fe.category_id ? String(fe.category_id) : '',
    dayOfMonth: String(fe.day_of_month),
    isPermanent: fe.is_permanent,
    startDate: fe.start_date,
    endDate: fe.end_date ?? '',
  }
}

/** Fixed expense is over when it has an end date in a month already past. */
function isFinished(fe: FixedExpense): boolean {
  if (fe.is_permanent || !fe.end_date) return false
  const now = new Date()
  const currentMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
  return fe.end_date.slice(0, 7) < currentMonth
}

export default function FixedExpensesManager({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  // null = listing; 'new' = creating; number = editing that id
  const [mode, setMode] = useState<null | 'new' | number>(null)
  const [form, setForm] = useState<FormState>(emptyForm)

  const { data: expenses, isLoading } = useQuery({
    queryKey: ['fixed-expenses'],
    queryFn: getFixedExpenses,
  })
  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: getCategories })
  const expenseCategories = (categories ?? []).filter((c) => c.type === 'expense')

  const invalidate = () => {
    for (const key of ['fixed-expenses', 'transactions', 'balance', 'transactions-grouped']) {
      queryClient.invalidateQueries({ queryKey: [key] })
    }
  }

  const createMut = useMutation({
    mutationFn: createFixedExpense,
    onSuccess: () => {
      invalidate()
      setMode(null)
      toast.success('Despesa fixa cadastrada.')
    },
    onError: (err) => toast.error(`Erro ao cadastrar: ${extractError(err)}`),
  })

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<FixedExpenseCreate> }) =>
      updateFixedExpense(id, data),
    onSuccess: () => {
      invalidate()
      setMode(null)
      toast.success('Despesa fixa atualizada.')
    },
    onError: (err) => toast.error(`Erro ao atualizar: ${extractError(err)}`),
  })

  const deleteMut = useMutation({
    mutationFn: deleteFixedExpense,
    onSuccess: () => {
      invalidate()
      toast.success('Despesa fixa excluída.')
    },
    onError: (err) => toast.error(`Erro ao excluir: ${extractError(err)}`),
  })

  const sorted = useMemo(
    () =>
      [...(expenses ?? [])].sort((a, b) => {
        const fa = isFinished(a) ? 1 : 0
        const fb = isFinished(b) ? 1 : 0
        if (fa !== fb) return fa - fb
        return a.day_of_month - b.day_of_month
      }),
    [expenses],
  )

  const monthlyTotal = sorted
    .filter((fe) => !isFinished(fe))
    .reduce((sum, fe) => sum + Number(fe.amount), 0)

  const openNew = () => {
    setForm(emptyForm())
    setMode('new')
  }

  const openEdit = (fe: FixedExpense) => {
    setForm(formFromExpense(fe))
    setMode(fe.id)
  }

  const handleDelete = async (fe: FixedExpense) => {
    const ok = await confirm({
      title: 'Excluir despesa fixa',
      message: `Excluir "${fe.description}"? Todas as transações geradas por ela (inclusive meses passados) também serão removidas. Essa ação não pode ser desfeita.`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    })
    if (ok) deleteMut.mutate(fe.id)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.isPermanent && !form.endDate) {
      toast.warning('Informe a data final ou marque como permanente.')
      return
    }
    if (!form.isPermanent && form.endDate < form.startDate) {
      toast.warning('A data final não pode ser anterior ao início.')
      return
    }
    const data: FixedExpenseCreate = {
      description: form.description.trim(),
      amount: Number(form.amount),
      category_id: form.categoryId ? Number(form.categoryId) : null,
      day_of_month: Number(form.dayOfMonth),
      is_permanent: form.isPermanent,
      start_date: form.startDate,
      end_date: form.isPermanent ? null : form.endDate,
    }
    if (mode === 'new') createMut.mutate(data)
    else if (typeof mode === 'number') updateMut.mutate({ id: mode, data })
  }

  const saving = createMut.isPending || updateMut.isPending
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const durationBtn = (active: boolean) =>
    `flex-1 py-2 rounded-lg text-xs font-medium transition-colors ${
      active
        ? 'bg-primary/15 text-primary border border-primary/40'
        : 'text-on-surface-variant border border-outline-variant hover:bg-surface-container-high'
    }`

  return (
    <Modal
      title={mode === null ? 'Despesas fixas' : mode === 'new' ? 'Nova despesa fixa' : 'Editar despesa fixa'}
      onClose={mode === null ? onClose : () => setMode(null)}
      width="lg"
    >
      {mode === null ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-on-surface-variant">Total mensal ativo</p>
              <p className="text-xl font-black text-error">{fmt(monthlyTotal)}</p>
            </div>
            <button
              onClick={openNew}
              className="flex items-center gap-2 bg-primary text-on-primary px-4 py-2 rounded-lg text-sm font-bold hover:bg-primary/90 active:scale-95 transition-all"
            >
              <span className="material-symbols-outlined text-base">add</span>
              Nova despesa fixa
            </button>
          </div>

          {isLoading ? (
            <p className="text-sm text-on-surface-variant py-8 text-center">Carregando...</p>
          ) : sorted.length === 0 ? (
            <div className="border border-dashed border-outline-variant rounded-lg py-10 text-center">
              <span className="material-symbols-outlined text-3xl text-on-surface-variant">event_repeat</span>
              <p className="text-sm text-on-surface-variant mt-2">Nenhuma despesa fixa cadastrada.</p>
            </div>
          ) : (
            <ul className="divide-y divide-outline-variant border border-outline-variant rounded-lg">
              {sorted.map((fe) => {
                const finished = isFinished(fe)
                return (
                  <li
                    key={fe.id}
                    className={`flex items-center gap-3 px-4 py-3 ${finished ? 'opacity-50' : ''}`}
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface-container-high flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-base text-on-surface-variant">
                        {fe.icon || 'repeat'}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-on-surface truncate">{fe.description}</p>
                      <p className="text-xs text-on-surface-variant truncate">
                        Todo dia {fe.day_of_month}
                        {fe.category && ` · ${fe.category.name}`}
                        {' · '}
                        {fe.is_permanent || !fe.end_date
                          ? `desde ${fmtMonth(fe.start_date)}`
                          : `${fmtMonth(fe.start_date)} – ${fmtMonth(fe.end_date)}`}
                        {finished && ' · encerrada'}
                      </p>
                    </div>
                    <p className="text-sm font-bold text-on-surface whitespace-nowrap">{fmt(Number(fe.amount))}</p>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEdit(fe)}
                        title="Editar"
                        aria-label={`Editar ${fe.description}`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-surface-container-high"
                      >
                        <span className="material-symbols-outlined text-base">edit</span>
                      </button>
                      <button
                        onClick={() => handleDelete(fe)}
                        disabled={deleteMut.isPending}
                        title="Excluir"
                        aria-label={`Excluir ${fe.description}`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-surface-container-high disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-base">delete</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-secondary mb-1">Descrição</label>
            <input
              type="text"
              required
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              className={inputClass}
              placeholder="Ex: Aluguel"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-secondary mb-1">Valor (R$)</label>
              <input
                type="number"
                required
                step="0.01"
                min="0.01"
                value={form.amount}
                onChange={(e) => set('amount', e.target.value)}
                className={inputClass}
                placeholder="0,00"
              />
            </div>
            <div>
              <label className="block text-xs text-secondary mb-1">Dia do mês</label>
              <input
                type="number"
                required
                min="1"
                max="31"
                value={form.dayOfMonth}
                onChange={(e) => set('dayOfMonth', e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-secondary mb-1">Categoria</label>
            <select
              value={form.categoryId}
              onChange={(e) => set('categoryId', e.target.value)}
              className={inputClass}
            >
              <option value="">Sem categoria</option>
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-secondary mb-1">Início</label>
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(e) => set('startDate', e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-secondary mb-1">Duração</label>
              <div className="flex gap-2">
                <button type="button" onClick={() => set('isPermanent', true)} className={durationBtn(form.isPermanent)}>
                  Permanente
                </button>
                <button type="button" onClick={() => set('isPermanent', false)} className={durationBtn(!form.isPermanent)}>
                  Com prazo
                </button>
              </div>
            </div>
          </div>

          {!form.isPermanent && (
            <div>
              <label className="block text-xs text-secondary mb-1">Data final</label>
              <input
                type="date"
                required
                value={form.endDate}
                onChange={(e) => set('endDate', e.target.value)}
                className={inputClass}
              />
            </div>
          )}

          {typeof mode === 'number' && (
            <p className="text-xs text-on-surface-variant flex items-start gap-2">
              <span className="material-symbols-outlined text-sm text-primary">info</span>
              As alterações valem a partir do mês atual. Lançamentos de meses anteriores são mantidos como histórico.
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMode(null)}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-outline-variant text-on-surface-variant hover:bg-surface-container-high"
            >
              Voltar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm font-bold bg-primary text-on-primary hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? 'Salvando...' : mode === 'new' ? 'Cadastrar' : 'Salvar alterações'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
