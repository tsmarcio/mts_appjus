import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowRight, CalendarClock, CalendarRange, ChartNoAxesCombined, Wallet } from 'lucide-react'
import { currentPeriodValue, dashboardMetrics, dashboardRange, interestCalendar } from './dashboardMetrics'
import type { DashboardContract } from './dashboardMetrics'
import { accruedContractInterest, formatReceiptCents as money, formatReceiptDay, paymentCalendar, remainingPrincipal } from './contractReceipts'
import './Dashboard.css'

type Period = 'month' | 'year'
type Selection = { period: Period; value: string }
type PortfolioContract = DashboardContract & { id: string; client: string }

function PeriodInput({ selection, today, label, onChange }: {
  selection: Selection
  today: string
  label: string
  onChange: (value: string) => void
}) {
  const annual = selection.period === 'year'
  return (
    <input
      aria-label={label}
      className="finance-period-input"
      inputMode={annual ? 'numeric' : undefined}
      max={currentPeriodValue(selection.period, today)}
      min={annual ? 1 : undefined}
      onChange={(event) => onChange(event.target.value)}
      type={annual ? 'number' : 'month'}
      value={selection.value}
    />
  )
}

export function FinancialDashboard({ contracts }: { contracts: PortfolioContract[] }) {
  const [today, setToday] = useState(() => paymentCalendar().dateKey)
  const [general, setGeneral] = useState<Selection | null>(null)
  const [entries, setEntries] = useState<Selection | null>(null)
  const [projectionMonth, setProjectionMonth] = useState<string | null>(null)
  const [annual, setAnnual] = useState<string | null>(null)
  const [contractId, setContractId] = useState('')
  const [selectedPeriod, setSelectedPeriod] = useState('')

  const currentMonth = today.slice(0, 7)
  const currentYear = today.slice(0, 4)
  const generalSelection = general ?? { period: 'month', value: currentMonth }
  const generalRange = dashboardRange(generalSelection.period, generalSelection.value, today)
  const generalYear = generalRange.start.slice(0, 4)
  const generalMonth = generalSelection.period === 'month' ? generalRange.start.slice(0, 7)
    : generalYear === currentYear ? currentMonth : generalYear + '-01'
  const entrySelection = entries ?? generalSelection
  const entryRange = dashboardRange(entrySelection.period, entrySelection.value, today)
  const year = annual === 'all' ? '' : dashboardRange('year', annual ?? generalYear, today).start.slice(0, 4)
  const monthRange = dashboardRange('month', projectionMonth ?? generalMonth, today)
  const monthStart = monthRange.start.slice(0, 7) === currentMonth ? today : monthRange.start

  const current = useMemo(() => dashboardMetrics(contracts, 'all', '', today, true), [contracts, today])
  const calendar = useMemo(() => interestCalendar(current, year, today), [current, today, year])
  const annualReceived = calendar.reduce((sum, bucket) => sum + bucket.received, 0)
  const annualExpected = calendar.reduce((sum, bucket) => sum + bucket.expected, 0)
  let entryInterest = 0
  for (const [month, interest] of current.receivedByMonth) {
    if (month >= entryRange.start.slice(0, 7) && month <= entryRange.reference.slice(0, 7)) entryInterest += interest
  }

  const projection = useMemo(() => monthStart === today ? current : dashboardMetrics(contracts, 'day', monthStart, today),
    [contracts, current, monthStart, today])
  const open = useMemo(() => contracts.filter(({ status, startDate }) => status !== 'closed' && (!startDate || startDate <= today))
    .map((contract) => ({
      ...contract,
      principal: remainingPrincipal({ ...contract, receipts: contract.receipts.filter(({ date, month }) => date ? date <= today : month <= today.slice(0, 7)) }),
      unpaidInterest: accruedContractInterest(contract, contract.duration, false, today).unpaid,
    })).sort((a, b) => a.client.localeCompare(b.client, 'pt-BR') || a.id.localeCompare(b.id)), [contracts, today])
  const selectedContract = open.find(({ id }) => id === contractId)
  const principal = selectedContract?.principal ?? open.reduce((sum, contract) => sum + contract.principal, 0)
  const selectedBucket = calendar.find(({ key }) => key === selectedPeriod)
  const maxCents = Math.max(...calendar.map(({ received, expected }) => received + expected), 1)

  useEffect(() => {
    const updateToday = () => setToday(paymentCalendar().dateKey)
    const timer = window.setInterval(updateToday, 30_000)
    window.addEventListener('focus', updateToday)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateToday)
    }
  }, [])

  function changeGeneral(selection: Selection | null) {
    setGeneral(selection)
    setEntries(null)
    setProjectionMonth(null)
    setAnnual(null)
    setSelectedPeriod('')
  }

  return (
    <section aria-label="Visão financeira" className="finance-dashboard">
      <div className="finance-filters">
        <div className="finance-periods" role="group" aria-label="Período do Dashboard">
          <button type="button" aria-pressed={generalSelection.period === 'month'} onClick={() => changeGeneral(null)}>Mês</button>
          <button type="button" aria-pressed={generalSelection.period === 'year'} onClick={() => changeGeneral({ period: 'year', value: currentYear })}>Ano</button>
        </div>
        <PeriodInput label="Período geral do Dashboard" selection={generalSelection} today={today}
          onChange={(value) => changeGeneral({ ...generalSelection, value })} />
        {general ? <button className="finance-period-reset" onClick={() => changeGeneral(null)} type="button">Voltar ao mês atual</button> : null}
      </div>

      <div className="finance-kpis">
        <article className="finance-kpi finance-mint">
          <div className="finance-icon"><ArrowDownLeft size={20} aria-hidden="true" /></div>
          <h2>Entradas de juros</h2>
          <strong>{money(entryInterest)}</strong>
          <span>Juros recebidos no mês ou no ano.</span>
          <div className="finance-card-filter">
            <select aria-label="Período das entradas de juros" value={entrySelection.period}
              onChange={(event) => {
                const period = event.target.value as Period
                setEntries({ period, value: period === 'month' ? generalMonth : generalYear })
              }}>
              <option value="month">Mês</option>
              <option value="year">Ano</option>
            </select>
            <PeriodInput label="Data das entradas de juros" selection={entrySelection} today={today}
              onChange={(value) => setEntries({ ...entrySelection, value })} />
          </div>
        </article>

        <article className="finance-kpi finance-teal">
          <div className="finance-icon"><CalendarClock size={20} aria-hidden="true" /></div>
          <h2>Juros a receber no mês</h2>
          <strong>{money(projection.forecastMonth)}</strong>
          <span>{formatReceiptDay(monthStart)} a {formatReceiptDay(projection.forecastMonthEnd)}</span>
          {projection.estimatedStatuses ? <span>Estimativa do início do mês.</span> : null}
          <div className="finance-card-filter">
            <PeriodInput label="Mês dos juros a receber" selection={{ period: 'month', value: projectionMonth ?? generalMonth }}
              today={today} onChange={setProjectionMonth} />
          </div>
        </article>

        <article className="finance-kpi finance-blue">
          <div className="finance-icon"><CalendarRange size={20} aria-hidden="true" /></div>
          <h2>Juros no ano</h2>
          <strong>{money(annualReceived + annualExpected)}</strong>
          <span>Recebidos {money(annualReceived)}</span>
          {(!year || year === currentYear) ? <span>Previstos até 31/12/{currentYear} {money(annualExpected)}</span> : null}
          <div className="finance-card-filter">
            <select aria-label="Período dos juros no ano" value={year ? 'year' : 'all'} onChange={(event) => {
              setAnnual(event.target.value === 'all' ? 'all' : generalYear)
              setSelectedPeriod('')
            }}>
              <option value="year">Ano</option>
              <option value="all">Total</option>
            </select>
            {year ? <PeriodInput label="Ano dos juros" selection={{ period: 'year', value: annual ?? generalYear }} today={today}
              onChange={(value) => { setAnnual(value); setSelectedPeriod('') }} /> : null}
          </div>
        </article>

        <article className="finance-kpi finance-gold">
          <div className="finance-icon"><Wallet size={20} aria-hidden="true" /></div>
          <h2>Juros acumulados</h2>
          <strong>{money(current.accumulatedInterest)}</strong>
          <span>Juros recebidos desde o início até hoje, {formatReceiptDay(today)}.</span>
          <span>Retroativos em aberto {money(open.reduce((sum, contract) => sum + contract.unpaidInterest, 0))}</span>
        </article>
      </div>

      <div className="finance-details">
        <section className="finance-panel" aria-labelledby="receivables-title">
          <header className="finance-panel-header">
            <h2 id="receivables-title"><ChartNoAxesCombined size={19} aria-hidden="true" /> {year ? 'Juros mês a mês em ' + year : 'Juros por ano'}</h2>
          </header>
          <div className="finance-chart-total" aria-live="polite">
            {selectedBucket ? (
              <span>{selectedBucket.description} · Recebidos {money(selectedBucket.received)} · Previstos {money(selectedBucket.expected)}</span>
            ) : <span>{year ? 'Selecione um mês.' : 'Selecione um ano.'}</span>}
          </div>
          <div className={year ? 'finance-chart' : 'finance-chart finance-chart-years'} role="group" aria-label="Juros recebidos e previstos">
            {calendar.map((bucket) => (
              <button
                aria-label={bucket.description + ', recebidos ' + money(bucket.received) + ', previstos ' + money(bucket.expected)}
                aria-pressed={selectedPeriod === bucket.key}
                className="finance-chart-column"
                key={bucket.key}
                onClick={() => setSelectedPeriod(selectedPeriod === bucket.key ? '' : bucket.key)}
                type="button"
              >
                <span className="finance-chart-track" aria-hidden="true">
                  <span className="finance-chart-bar finance-chart-expected" style={{ height: (bucket.expected / maxCents * 100) + '%' }} />
                  <span className="finance-chart-bar finance-chart-received" style={{ height: (bucket.received / maxCents * 100) + '%' }} />
                </span>
                <span>{bucket.label}</span>
              </button>
            ))}
          </div>
          <p className="finance-chart-legend"><span>Recebidos</span><span>Previstos</span></p>
        </section>

        <section className="finance-panel" aria-labelledby="portfolio-title">
          <header className="finance-panel-header">
            <h2 id="portfolio-title"><Wallet size={19} aria-hidden="true" /> Carteira de contratos</h2>
          </header>
          <div className="finance-chart-total">
            <strong>{money(principal)}</strong>
            <span>Saldo de principal em aberto · {selectedContract ? selectedContract.client : open.length + ' contratos'}</span>
          </div>
          <div className="finance-card-filter">
            <select aria-label="Contrato da carteira" value={selectedContract?.id ?? ''} onChange={(event) => setContractId(event.target.value)}>
              <option value="">Total em aberto</option>
              {open.map(({ id, client }) => <option key={id} value={id}>{client} ({id})</option>)}
            </select>
          </div>
          <a className="finance-contract-link" href="#contratos">Ver contratos <ArrowRight size={15} aria-hidden="true" /></a>
        </section>
      </div>
    </section>
  )
}
