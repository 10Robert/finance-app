import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCategories,
  getCreditCards,
  getCreditCardSubscriptions,
  createCreditCardExpense,
  updateCreditCardExpense,
  deleteCreditCardExpense,
} from '../api/client'
import type { CreditCardExpense, CreditCardExpenseCreate } from '../types'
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
  cardId: string
  categoryId: string
  startDate: string
}

function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Subscriptions live on a credit card (CreditCardExpense with is_subscription):
 * the backend projects one charge per bill for the next 24 months and mirrors
 * each one as a Transaction on the bill due date.
 */
export default function SubscriptionsManager({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  // null = listing; 'new' = creating; number = editing that id
  const [mode, setMode] = useState<null | 'new' | number>(null)
  const [form, setForm] = useState<FormState>({
    description: '', amount: '', cardId: '', categoryId: '', startDate: todayIso(),
  })

  const { data: subs, isLoading } = useQuery({
    queryKey: ['cc-subscriptions'],
    queryFn: getCreditCardSubscriptions,
  })
  const { data: cards } = useQuery({ queryKey: ['cc-cards'], queryFn: getCreditCards })
  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: getCategories })

  const activeCards = (cards ?? []).filter((c) => c.active)
  const cardById = useMemo(() => new Map((cards ?? []).map((c) => [c.id, c])), [cards])
  const expenseCategories = (categories ?? []).filter((c) => c.type === 'expense')

  const invalidate = () => {
    for (const key of [
      'cc-subscriptions', 'cc-expenses', 'cc-bill', 'cc-bill-months', 'cc-cards',
      'cc-by-category', 'cc-by-type', 'cc-daily',
      'transactions', 'balance', 'transactions-grouped',
    ]) {
      queryClient.invalidateQueries({ queryKey: [key] })
    }
  }

  const createMut = useMutation({
    mutationFn: createCreditCardExpense,
    onSuccess: () => {
      invalidate()
      setMode(null)
      toast.success('Assinatura cadastrada.')
    },
    onError: (err) => toast.error(`Erro ao cadastrar: ${extractError(err)}`),
  })

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<CreditCardExpenseCreate> }) =>
      updateCreditCardExpense(id, data),
    onSuccess: () => {
      invalidate()
      setMode(null)
      toast.success('Assinatura atualizada.')
    },
    onError: (err) => toast.error(`Erro ao atualizar: ${extractError(err)}`),
  })

  const deleteMut = useMutation({
    mutationFn: deleteCreditCardExpense,
    onSuccess: () => {
      invalidate()
      toast.success('Assinatura excluída.')
    },
    onError: (err) => toast.error(`Erro ao excluir: ${extractError(err)}`),
  })

  const list = subs ?? []
  const monthlyTotal = list
    .filter((s) => !s.is_refunded)
    .reduce((sum, s) => sum + Number(s.amount), 0)

  const openNew = () => {
    setForm({
      description: '',
      amount: '',
      cardId: activeCards.length === 1 ? String(activeCards[0].id) : '',
      categoryId: '',
      startDate: todayIso(),
    })
    setMode('new')
  }

  const openEdit = (s: CreditCardExpense) => {
    setForm({
      description: s.description,
      amount: String(Number(s.amount)),
      cardId: String(s.credit_card_id),
      categoryId: s.category_id ? String(s.category_id) : '',
      startDate: s.purchase_date,
    })
    setMode(s.id)
  }

  const handleDelete = async (s: CreditCardExpense) => {
    const ok = await confirm({
      title: 'Excluir assinatura',
      message: `Excluir "${s.description}"? Todas as cobranças dela nas faturas e as transações geradas também serão removidas. Essa ação não pode ser desfeita.`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    })
    if (ok) deleteMut.mutate(s.id)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.cardId) {
      toast.warning('Escolha o cartão onde a assinatura é cobrada.')
      return
    }
    const data: CreditCardExpenseCreate = {
      credit_card_id: Number(form.cardId),
      category_id: form.categoryId ? Number(form.categoryId) : null,
      description: form.description.trim(),
      amount: Number(form.amount),
      purchase_date: form.startDate,
      installment_count: 1,
      is_subscription: true,
      icon: 'subscriptions',
    }
    if (mode === 'new') createMut.mutate(data)
    else if (typeof mode === 'number') updateMut.mutate({ id: mode, data })
  }

  const saving = createMut.isPending || updateMut.isPending
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  return (
    <Modal
      title={mode === null ? 'Assinaturas' : mode === 'new' ? 'Nova assinatura' : 'Editar assinatura'}
      onClose={mode === null ? onClose : () => setMode(null)}
      width="lg"
    >
      {mode === null ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-on-surface-variant">Total mensal</p>
              <p className="text-xl font-black text-error">{fmt(monthlyTotal)}</p>
            </div>
            <button
              onClick={openNew}
              disabled={activeCards.length === 0}
              title={activeCards.length === 0 ? 'Cadastre um cartão de crédito primeiro' : undefined}
              className="flex items-center gap-2 bg-primary text-on-primary px-4 py-2 rounded-lg text-sm font-bold hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-50 disabled:active:scale-100"
            >
              <span className="material-symbols-outlined text-base">add</span>
              Nova assinatura
            </button>
          </div>

          {cards && activeCards.length === 0 && (
            <p className="text-xs text-on-surface-variant flex items-start gap-2 bg-primary/5 border border-primary/20 rounded-lg p-3">
              <span className="material-symbols-outlined text-sm text-primary">info</span>
              Assinaturas são cobradas no cartão de crédito. Cadastre um cartão na tela Cartão de Crédito para poder adicionar.
            </p>
          )}

          {isLoading ? (
            <p className="text-sm text-on-surface-variant py-8 text-center">Carregando...</p>
          ) : list.length === 0 ? (
            <div className="border border-dashed border-outline-variant rounded-lg py-10 text-center">
              <span className="material-symbols-outlined text-3xl text-on-surface-variant">subscriptions</span>
              <p className="text-sm text-on-surface-variant mt-2">Nenhuma assinatura cadastrada.</p>
            </div>
          ) : (
            <ul className="divide-y divide-outline-variant border border-outline-variant rounded-lg">
              {list.map((s) => {
                const card = cardById.get(s.credit_card_id)
                return (
                  <li key={s.id} className={`flex items-center gap-3 px-4 py-3 ${s.is_refunded ? 'opacity-50' : ''}`}>
                    <div className="w-9 h-9 rounded-lg bg-surface-container-high flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-base text-on-surface-variant">
                        {s.icon || 'subscriptions'}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-on-surface truncate">{s.description}</p>
                      <p className="text-xs text-on-surface-variant truncate flex items-center gap-1">
                        {card && (
                          <span className="inline-block w-2 h-2 rounded-full" style={{ background: card.color }} />
                        )}
                        {card?.name ?? 'Cartão'}
                        {s.category && ` · ${s.category.name}`}
                        {` · desde ${fmtMonth(s.purchase_date)}`}
                        {s.is_refunded && ' · reembolsada'}
                      </p>
                    </div>
                    <p className="text-sm font-bold text-on-surface whitespace-nowrap">
                      {fmt(Number(s.amount))}
                      <span className="text-xs font-normal text-on-surface-variant">/mês</span>
                    </p>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEdit(s)}
                        title="Editar"
                        aria-label={`Editar ${s.description}`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-surface-container-high"
                      >
                        <span className="material-symbols-outlined text-base">edit</span>
                      </button>
                      <button
                        onClick={() => handleDelete(s)}
                        disabled={deleteMut.isPending}
                        title="Excluir"
                        aria-label={`Excluir ${s.description}`}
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
            <label className="block text-xs text-secondary mb-1">Serviço</label>
            <input
              type="text"
              required
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              className={inputClass}
              placeholder="Ex: Netflix, Spotify"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-secondary mb-1">Valor mensal (R$)</label>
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
              <label className="block text-xs text-secondary mb-1">Primeira cobrança</label>
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(e) => set('startDate', e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-secondary mb-1">Cartão</label>
              <select
                required
                value={form.cardId}
                onChange={(e) => set('cardId', e.target.value)}
                className={inputClass}
              >
                <option value="">Selecione...</option>
                {(cards ?? [])
                  .filter((c) => c.active || String(c.id) === form.cardId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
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
          </div>

          <p className="text-xs text-on-surface-variant flex items-start gap-2">
            <span className="material-symbols-outlined text-sm text-primary">info</span>
            A cobrança entra todo mês na fatura do cartão escolhido (projetada para os próximos 24 meses).
          </p>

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
