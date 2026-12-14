import { useEffect, useRef, useState } from 'react'
import { useEscapeKey } from '../../utils/a11y'

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]
const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

export interface Period {
  year: number
  /** undefined = visão anual */
  month?: number
}

/**
 * Seletor de período: alterna Mês/Ano, setas para anterior/próximo,
 * rótulo clicável que abre uma grade de meses e atalho "Hoje".
 */
export default function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const now = new Date()
  const curYear = now.getFullYear()
  const curMonth = now.getMonth() + 1
  const { year, month } = value
  const isMonthly = month !== undefined

  const [open, setOpen] = useState(false)
  const [gridYear, setGridYear] = useState(year)
  const boxRef = useRef<HTMLDivElement>(null)

  useEscapeKey(open, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const step = (delta: number) => {
    if (!isMonthly) return onChange({ year: year + delta })
    const idx = year * 12 + (month - 1) + delta
    onChange({ year: Math.floor(idx / 12), month: (idx % 12) + 1 })
  }

  const isCurrent = isMonthly ? year === curYear && month === curMonth : year === curYear
  const label = isMonthly ? `${MONTHS[month - 1]} ${year}` : `Ano ${year}`

  const segBtn = (active: boolean) =>
    `px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
      active ? 'bg-secondary-container text-on-surface' : 'text-secondary hover:text-on-surface'
    }`
  const iconBtn =
    'p-1.5 rounded-md text-secondary hover:text-on-surface hover:bg-secondary-container/60 transition-colors flex items-center'

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Mês / Ano */}
      <div className="flex items-center bg-surface-container border border-outline-variant p-1 rounded-lg" role="group" aria-label="Tipo de visão">
        <button
          className={segBtn(isMonthly)}
          aria-pressed={isMonthly}
          onClick={() => !isMonthly && onChange({ year, month: year === curYear ? curMonth : 1 })}
        >
          Mês
        </button>
        <button className={segBtn(!isMonthly)} aria-pressed={!isMonthly} onClick={() => isMonthly && onChange({ year })}>
          Ano
        </button>
      </div>

      {/* Navegação */}
      <div ref={boxRef} className="relative flex items-center bg-surface-container border border-outline-variant p-1 rounded-lg">
        <button className={iconBtn} onClick={() => step(-1)} aria-label={isMonthly ? 'Mês anterior' : 'Ano anterior'}>
          <span className="material-symbols-outlined text-base" aria-hidden="true">chevron_left</span>
        </button>
        <button
          className="flex items-center gap-1.5 px-3 py-1.5 min-w-[150px] justify-center text-xs font-semibold rounded-md text-on-surface hover:bg-secondary-container/60 transition-colors"
          onClick={() => {
            setGridYear(year)
            setOpen((o) => !o)
          }}
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <span className="material-symbols-outlined text-sm text-primary" aria-hidden="true">calendar_month</span>
          {label}
          <span className="material-symbols-outlined text-sm text-secondary" aria-hidden="true">
            {open ? 'expand_less' : 'expand_more'}
          </span>
        </button>
        <button className={iconBtn} onClick={() => step(1)} aria-label={isMonthly ? 'Próximo mês' : 'Próximo ano'}>
          <span className="material-symbols-outlined text-base" aria-hidden="true">chevron_right</span>
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Escolher período"
            className="absolute right-0 top-full mt-2 z-40 w-72 bg-surface-container border border-outline-variant rounded-xl p-4"
          >
            <div className="flex items-center justify-between mb-3">
              <button className={iconBtn} onClick={() => setGridYear((y) => y - 1)} aria-label="Ano anterior">
                <span className="material-symbols-outlined text-base" aria-hidden="true">chevron_left</span>
              </button>
              <button
                className="text-sm font-bold text-on-surface hover:text-primary transition-colors"
                onClick={() => {
                  onChange({ year: gridYear })
                  setOpen(false)
                }}
                title="Ver o ano inteiro"
              >
                {gridYear}
              </button>
              <button className={iconBtn} onClick={() => setGridYear((y) => y + 1)} aria-label="Próximo ano">
                <span className="material-symbols-outlined text-base" aria-hidden="true">chevron_right</span>
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS_SHORT.map((m, i) => {
                const selected = isMonthly && gridYear === year && month === i + 1
                const today = gridYear === curYear && i + 1 === curMonth
                return (
                  <button
                    key={m}
                    onClick={() => {
                      onChange({ year: gridYear, month: i + 1 })
                      setOpen(false)
                    }}
                    className={`py-2 text-xs font-medium rounded-md border transition-colors ${
                      selected
                        ? 'bg-primary text-on-primary border-primary'
                        : today
                          ? 'border-primary/60 text-primary hover:bg-secondary-container'
                          : 'border-transparent text-on-surface-variant hover:bg-secondary-container hover:text-on-surface'
                    }`}
                  >
                    {m}
                  </button>
                )
              })}
            </div>
            <button
              className="mt-3 w-full py-1.5 text-xs font-medium rounded-md border border-outline-variant text-secondary hover:text-on-surface hover:border-primary transition-colors"
              onClick={() => {
                onChange({ year: gridYear })
                setOpen(false)
              }}
            >
              Ver ano inteiro de {gridYear}
            </button>
          </div>
        )}
      </div>

      {!isCurrent && (
        <button
          className="px-3 py-2 text-xs font-medium rounded-lg border border-primary text-primary hover:bg-primary/10 transition-colors flex items-center gap-1"
          onClick={() => onChange(isMonthly ? { year: curYear, month: curMonth } : { year: curYear })}
        >
          <span className="material-symbols-outlined text-sm" aria-hidden="true">today</span>
          Hoje
        </button>
      )}
    </div>
  )
}
