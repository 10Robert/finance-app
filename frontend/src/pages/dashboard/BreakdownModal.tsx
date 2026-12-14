import { useQuery } from '@tanstack/react-query'
import { getPeriodBreakdown } from '../../api/client'
import { Modal } from '../creditcards/shared'

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

const fmt = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v))

const fmtDate = (d: string) =>
  new Date(d + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

/** Pop-up com o resumo das receitas ou despesas do período, agrupadas por categoria. */
export default function BreakdownModal({
  type, year, month, onClose,
}: {
  type: 'income' | 'expense'
  year: number
  month?: number
  onClose: () => void
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['period-breakdown', { type, year, month }],
    queryFn: () => getPeriodBreakdown({ type, year, month }),
  })

  const isIncome = type === 'income'
  const accent = isIncome ? 'text-tertiary' : 'text-error'
  const period = month ? `${MONTHS[month - 1]} ${year}` : `Ano ${year}`
  const total = data ? Number(data.total) : 0

  return (
    <Modal title={`${isIncome ? 'Receitas' : 'Despesas'} — ${period}`} onClose={onClose} width="lg">
      {/* Total */}
      <div className="flex items-end justify-between bg-surface-container-low border border-outline-variant rounded-xl p-4 mb-5">
        <div>
          <p className="text-xs text-secondary uppercase tracking-wide">Total</p>
          <p className={`text-2xl font-bold tracking-tight ${accent}`}>{fmt(total)}</p>
        </div>
        <p className="text-xs text-secondary">
          {data ? `${data.count} ${data.count === 1 ? 'lançamento' : 'lançamentos'}` : ''}
        </p>
      </div>

      {isLoading && <p className="text-sm text-secondary text-center py-8">Carregando…</p>}
      {isError && <p className="text-sm text-error text-center py-8">Não foi possível carregar os dados.</p>}
      {data && data.groups.length === 0 && (
        <p className="text-sm text-secondary text-center py-8">
          Nenhuma {isIncome ? 'receita' : 'despesa'} no período.
        </p>
      )}

      <div className="space-y-5">
        {data?.groups.map((g) => {
          const pct = total > 0 ? (Number(g.total) / total) * 100 : 0
          return (
            <section key={g.category_name}>
              <header className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1.5 bg-secondary-container rounded-lg">
                    <span className={`material-symbols-outlined text-sm ${accent}`} aria-hidden="true">{g.icon}</span>
                  </div>
                  <h4 className="text-sm font-semibold text-on-surface truncate">{g.category_name}</h4>
                  <span className="text-[10px] text-secondary">{pct.toFixed(0)}%</span>
                </div>
                <span className={`text-sm font-bold ${accent}`}>{fmt(g.total)}</span>
              </header>
              <ul className="border border-outline-variant rounded-lg divide-y divide-outline-variant">
                {g.items.map((it) => (
                  <li key={it.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-xs text-secondary w-12 shrink-0">{fmtDate(it.date)}</span>
                      <span className="text-on-surface truncate" title={it.description}>{it.description}</span>
                    </div>
                    <span className="font-medium text-on-surface shrink-0">{fmt(it.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </Modal>
  )
}
