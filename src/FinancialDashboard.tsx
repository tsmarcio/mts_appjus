import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowRight, CalendarRange, ChartNoAxesCombined, Wallet } from 'lucide-react'
import { currentPeriodValue, dashboardMetrics } from './dashboardMetrics'
import type { DashboardContract, DashboardPeriod } from './dashboardMetrics'
import { formatReceiptCents as money, formatReceiptDay, paymentCalendar } from './contractReceipts'
import './Dashboard.css'

const periods = [
  ['month', 'Mês'],
  ['year', 'Ano'],
  ['day', 'Dia'],
  ['all', 'Total'],
] as const

const entryLabels = {
  month: 'Entradas no mês',
  year: 'Entradas no ano',
  day: 'Entradas no dia',
  all: 'Entradas de todo o período',
}

const portfolioStatuses = [
  { id: 'active', label: 'Ativos' },
  { id: 'paused', label: 'Pausados' },
  { id: 'overdue', label: 'Inadimplentes' },
  { id: 'closed', label: 'Encerrados' },
] as const

type CardId = 'entries' | 'forecast' | 'interest' | 'portfolio'
type PeriodSelection = { period: DashboardPeriod; value: string | null }

function PeriodInput({ selection, today, label, onChange }: {
  selection: PeriodSelection
  today: string
  label: string
  onChange: (value: string | null) => void
}) {
  const { period, value } = selection
  if (period === 'all') return null
  const current = currentPeriodValue(period, today)
  return (
    <input
      aria-label={`${period === 'month' ? 'Mês' : period === 'year' ? 'Ano' : 'Dia'} ${label}`}
      className="finance-period-input"
      inputMode={period === 'year' ? 'numeric' : undefined}
      max={current}
      min={period === 'year' ? 1 : undefined}
      onChange={(event) => onChange(event.target.value || null)}
      type={period === 'year' ? 'number' : period === 'day' ? 'date' : 'month'}
      value={value ?? current}
    />
  )
}

function CardPeriodFilter({ label, today, selection, onChange }: {
  label: string
  today: string
  selection?: PeriodSelection
  onChange: (selection: PeriodSelection | undefined) => void
}) {
  return (
    <div className="finance-card-filter">
      <select
        aria-label={`Período ${label}`}
        value={selection?.period ?? 'dashboard'}
        onChange={(event) => {
          const period = event.target.value as DashboardPeriod | 'dashboard'
          onChange(period === 'dashboard' ? undefined : { period, value: null })
        }}
      >
        <option value="dashboard">Filtro geral</option>
        {periods.map(([key, text]) => <option value={key} key={key}>{text}</option>)}
      </select>
      {selection ? (
        <PeriodInput label={label} selection={selection} today={today} onChange={(value) => onChange({ ...selection, value })} />
      ) : null}
    </div>
  )
}

export function FinancialDashboard({ contracts }: { contracts: DashboardContract[] }) {
  const [today, setToday] = useState(() => paymentCalendar().dateKey)
  const [globalFilter, setGlobalFilter] = useState<PeriodSelection>({ period: 'month', value: null })
  const [cardFilters, setCardFilters] = useState<Partial<Record<CardId, PeriodSelection>>>({})
  const [selected, setSelected] = useState<number | null>(null)
  const { global, entries, projection, interest, portfolio, total } = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof dashboardMetrics>>()
    function calculate({ period, value }: PeriodSelection) {
      const key = `${period}:${value ?? ''}`
      const cached = cache.get(key)
      if (cached) return cached
      const metrics = dashboardMetrics(contracts, period, value ?? '', today)
      cache.set(key, metrics)
      return metrics
    }
    return {
      global: calculate(globalFilter),
      entries: calculate(cardFilters.entries ?? globalFilter),
      projection: calculate(cardFilters.forecast ?? globalFilter),
      interest: calculate(cardFilters.interest ?? globalFilter),
      portfolio: calculate(cardFilters.portfolio ?? globalFilter),
      total: calculate({ period: 'all', value: null }),
    }
  }, [contracts, cardFilters, globalFilter, today])
  const { start, end, reference } = global.range
  const forecastDate = projection.range.reference
  const expectedRange = `${formatReceiptDay(forecastDate)} a ${formatReceiptDay(projection.forecastThrough)}`
  const periodRange = globalFilter.period === 'all' ? `Até ${formatReceiptDay(reference)}`
    : globalFilter.period === 'day' ? formatReceiptDay(start)
      : `${formatReceiptDay(start)} a ${formatReceiptDay(end)}`
  const maxCents = Math.max(...projection.months.map(({ cents }) => cents), 1)
  const selectedBucket = projection.months.find(({ start }) => start === selected)
  const openContracts = portfolio.statuses.active.count + portfolio.statuses.paused.count + portfolio.statuses.overdue.count

  useEffect(() => {
    const updateToday = () => setToday(paymentCalendar().dateKey)
    const timer = window.setInterval(updateToday, 30_000)
    window.addEventListener('focus', updateToday)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateToday)
    }
  }, [])

  function changeGlobal(next: PeriodSelection) {
    setGlobalFilter(next)
    if (!cardFilters.forecast) setSelected(null)
  }

  function changeCard(id: CardId, selection: PeriodSelection | undefined) {
    setCardFilters((current) => ({ ...current, [id]: selection }))
    if (id === 'forecast') setSelected(null)
  }

  const cards = [
    {
      id: 'entries',
      filterLabel: 'das entradas',
      label: entryLabels[cardFilters.entries?.period ?? globalFilter.period],
      value: entries.received.totalCents,
      note: `Juros ${money(entries.received.interestCents)} · Principal ${money(entries.received.principalCents)}`,
      total: entries.range.start && entries.received.totalCents !== total.received.totalCents ? total.received.totalCents : undefined,
      icon: ArrowDownLeft,
      tone: 'mint',
    },
    {
      id: 'forecast',
      filterLabel: 'da projeção',
      label: 'Juros a receber em 365 dias',
      value: projection.forecast,
      note: expectedRange,
      total: undefined,
      icon: CalendarRange,
      tone: 'blue',
    },
    {
      id: 'interest',
      filterLabel: 'dos juros acumulados',
      label: 'Juros acumulados',
      value: interest.accumulatedInterest,
      note: `Recebidos desde o início até ${formatReceiptDay(interest.range.reference)}`,
      total: interest.accumulatedInterest !== total.accumulatedInterest ? total.accumulatedInterest : undefined,
      icon: Wallet,
      tone: 'gold',
    },
  ] as const

  return (
    <section aria-label="Visão financeira" className="finance-dashboard">
      <div className="finance-filters">
        <div className="finance-periods" role="group" aria-label="Período do Dashboard">
          {periods.map(([key, label]) => (
            <button key={key} aria-pressed={globalFilter.period === key} onClick={() => changeGlobal({ period: key, value: null })} type="button">{label}</button>
          ))}
        </div>
        <PeriodInput label="do Dashboard" selection={globalFilter} today={today} onChange={(value) => changeGlobal({ ...globalFilter, value })} />
        {globalFilter.value !== null ? (
          <button className="finance-period-reset" onClick={() => changeGlobal({ ...globalFilter, value: null })} type="button">Voltar ao atual</button>
        ) : null}
        <span className="finance-filter-range" aria-live="polite">{periodRange}</span>
      </div>

      <div className="finance-kpis">
        {cards.map(({ id, filterLabel, label, value: amount, note, total: cardTotal, icon: Icon, tone }) => (
          <article className={`finance-kpi finance-${tone}`} key={id}>
            <div className="finance-icon"><Icon size={20} aria-hidden="true" /></div>
            <h2>{label}</h2>
            <strong>{money(amount)}</strong>
            <span>{note}</span>
            {cardTotal !== undefined ? <span className="finance-kpi-total">Total geral {money(cardTotal)}</span> : null}
            <CardPeriodFilter
              label={filterLabel}
              today={today}
              selection={cardFilters[id]}
              onChange={(selection) => changeCard(id, selection)}
            />
          </article>
        ))}
      </div>

      <div className="finance-details">
        <section className="finance-panel" aria-labelledby="receivables-title">
          <header className="finance-panel-header">
            <h2 id="receivables-title"><ChartNoAxesCombined size={19} aria-hidden="true" /> Projeção mensal de juros</h2>
          </header>
          <div className="finance-chart-total" aria-live="polite">
            {selectedBucket ? (
              <>
                <strong>{money(selectedBucket.cents)}</strong>
                <span>{selectedBucket.description}</span>
              </>
            ) : <span>Selecione um mês para ver o valor.</span>}
          </div>
          <div className="finance-chart" role="group" aria-label="Juros previstos por mês">
            {projection.months.map((bucket) => (
              <button
                aria-label={`${bucket.description}, ${money(bucket.cents)}`}
                aria-pressed={selected === bucket.start}
                className="finance-chart-column"
                key={bucket.start}
                onClick={() => setSelected(selected === bucket.start ? null : bucket.start)}
                type="button"
              >
                <span className="finance-chart-track" aria-hidden="true">
                  <span className="finance-chart-bar" style={{ height: `${bucket.cents / maxCents * 100}%` }} />
                </span>
                <span>{bucket.label}</span>
              </button>
            ))}
          </div>
          <p className="finance-note">
            Projeção sobre o saldo do principal, descontando os juros já pagos de cada mês.
            {projection.estimatedStatuses ? ' Antes do histórico de status, contratos em aberto são considerados ativos.' : ''}
          </p>
        </section>

        <section className="finance-panel" aria-labelledby="portfolio-title">
          <header className="finance-panel-header">
            <h2 id="portfolio-title"><Wallet size={19} aria-hidden="true" /> Carteira de contratos</h2>
          </header>
          <div className="finance-chart-total">
            <strong>{money(portfolio.outstandingPrincipal)}</strong>
            <span>Capital na rua em {formatReceiptDay(portfolio.range.reference)}</span>
          </div>
          <CardPeriodFilter label="da carteira" today={today} selection={cardFilters.portfolio} onChange={(selection) => changeCard('portfolio', selection)} />
          <dl className="finance-portfolio-summary">
            <div><dt>Contratos em aberto</dt><dd>{openContracts}</dd></div>
            <div><dt>Novos contratos no período</dt><dd>{portfolio.newContracts}</dd></div>
            <div><dt>Principal liberado no período</dt><dd>{money(portfolio.principalReleased)}</dd></div>
          </dl>
          <details className="finance-portfolio-details">
            <summary>Ver por status</summary>
            <dl className="finance-portfolio">
              {portfolioStatuses.map(({ id, label }) => (
                <div className={`portfolio-${id}`} key={id}>
                  <dt>{label}</dt>
                  <dd>{portfolio.statuses[id].count}</dd>
                  <dd className="finance-status-value">{money(portfolio.statuses[id].cents)}</dd>
                </div>
              ))}
            </dl>
          </details>
          <a className="finance-contract-link" href="#contratos">
            Ver contratos <ArrowRight size={15} aria-hidden="true" />
          </a>
        </section>
      </div>
    </section>
  )
}
