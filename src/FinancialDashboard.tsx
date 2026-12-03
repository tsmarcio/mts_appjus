import { useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowRight, CalendarClock, CalendarRange, ChartNoAxesCombined, Wallet } from 'lucide-react'
import { dashboardMetrics, dashboardRange, previousDashboardMonth, receivedInterestCalendar } from './dashboardMetrics'
import { ContractContacts } from './UpcomingContacts'
import { DashboardCalculation } from './DashboardCalculation'
import type { Calculation, CalculationLine } from './DashboardCalculation'
import type { ContactContract, ContactDates } from './contractContacts'
import { formatReceiptCents as money, formatReceiptDay, formatReceiptMonth, remainingPrincipal } from './contractReceipts'
import './Dashboard.css'

type AccumulationPeriod = 'all' | 'month' | 'year'
const calculationTitles = {
  entries: 'Entradas de juros',
  provision: 'Juros a receber no mês',
  annual: 'Juros no ano',
  accumulated: 'Juros acumulados',
  portfolio: 'Carteira de contratos',
}
type CalculationKey = keyof typeof calculationTitles

function CalculationButton({ metric, onClick }: { metric: CalculationKey; onClick: (key: CalculationKey) => void }) {
  return (
    <button className="finance-calculation-button" type="button" aria-haspopup="dialog"
      aria-label={`Ver cálculo — ${calculationTitles[metric]}`} onClick={() => onClick(metric)}>
      Ver cálculo
    </button>
  )
}

export function FinancialDashboard({ contracts, today, onSaveContact }: {
  contracts: ContactContract[]
  today: string
  onSaveContact: (id: string, dates: ContactDates) => Promise<string | undefined>
}) {
  const [selectedYear, setSelectedYear] = useState<string | null>(null)
  const [accumulationPeriod, setAccumulationPeriod] = useState<AccumulationPeriod>('all')
  const [accumulationMonth, setAccumulationMonth] = useState<string | null>(null)
  const [contractId, setContractId] = useState('')
  const [selectedPeriod, setSelectedPeriod] = useState('')
  const [calculationKey, setCalculationKey] = useState<CalculationKey | null>(null)

  const currentMonth = today.slice(0, 7)
  const currentYear = today.slice(0, 4)
  const previousMonth = previousDashboardMonth(today)
  const monthRange = dashboardRange('month', currentMonth, today)
  const yearRange = dashboardRange('year', selectedYear ?? currentYear, today)
  const year = yearRange.start.slice(0, 4)
  const accumulationRange = dashboardRange(accumulationPeriod,
    accumulationPeriod === 'month' ? accumulationMonth ?? currentMonth : year, today)

  const current = useMemo(() => dashboardMetrics(contracts, 'all', '', today, true), [contracts, today])
  const calendar = receivedInterestCalendar(current.receivedByMonth, year)
  const annualReceived = calendar.reduce((sum, bucket) => sum + bucket.received, 0)
  const entryInterest = current.receivedByMonth.get(previousMonth) ?? 0
  let accumulated = 0
  for (const [month, interest] of current.receivedByMonth) {
    if (month <= accumulationRange.reference.slice(0, 7)) accumulated += interest
  }

  const open = useMemo(() => contracts.filter(({ status, startDate }) => status !== 'closed' && (!startDate || startDate <= today))
    .map((contract) => ({
      ...contract,
      principal: remainingPrincipal({ ...contract, receipts: contract.receipts.filter(({ date, month }) => date ? date <= today : month <= today.slice(0, 7)) }),
    })).sort((a, b) => a.client.localeCompare(b.client, 'pt-BR') || a.id.localeCompare(b.id)), [contracts, today])
  const selectedContract = open.find(({ id }) => id === contractId)
  const principal = selectedContract?.principal ?? open.reduce((sum, contract) => sum + contract.principal, 0)
  const selectedBucket = calendar.find(({ key }) => key === selectedPeriod)
  const maxCents = Math.max(...calendar.map(({ received }) => received), 1)

  function getCalculation(key: CalculationKey): Calculation {
    const title = calculationTitles[key]
    const receivedLines = (include: (month: string) => boolean): CalculationLine[] => current.interestReceipts
      .filter(({ receipt }) => include(receipt.month))
      .map(({ contract, receipt }) => ({
        id: receipt.id, contract, cents: receipt.interestCents, date: receipt.date ?? receipt.month,
      }))

    switch (key) {
      case 'entries':
        return { title, period: formatReceiptMonth(previousMonth), total: entryInterest, lines: receivedLines((month) => month === previousMonth) }
      case 'provision':
        return {
          title,
          period: `${formatReceiptDay(monthRange.start)} a ${formatReceiptDay(monthRange.end)}`,
          total: current.forecastMonth,
          lines: current.monthProvision.map(({ contract, date, cents, balance, paid }) => ({
            id: date, contract, date, cents,
            note: `${money(balance)} × ${contract.ratePercent}%${paid ? ` − ${money(paid)} já recebidos` : ''}`,
          })),
        }
      case 'annual':
        return {
          title,
          period: `${formatReceiptDay(yearRange.start)} a ${formatReceiptDay(yearRange.reference)}`,
          total: annualReceived,
          lines: receivedLines((month) => month.startsWith(year + '-')),
        }
      case 'accumulated':
        return {
          title,
          period: `Desde o início até ${formatReceiptDay(accumulationRange.reference)}`,
          total: accumulated,
          lines: receivedLines((month) => month <= accumulationRange.reference.slice(0, 7)),
        }
      case 'portfolio':
        return {
          title,
          period: `Saldo de principal em ${formatReceiptDay(today)}`,
          total: principal,
          lines: (selectedContract ? [selectedContract] : open)
            .filter((contract) => contract.principal > 0)
            .map((contract) => ({
              id: contract.id, contract, cents: contract.principal,
              note: `${money(contract.principalCents)} emprestados − ${money(contract.principalCents - contract.principal)} devolvidos`,
            })),
        }
    }
  }

  return (
    <section aria-label="Visão financeira" className="finance-dashboard">
      <div className="finance-filters">
        <label htmlFor="finance-year">Ano</label>
        <input className="finance-period-input" id="finance-year" type="number" inputMode="numeric" min={1} max={currentYear}
          value={selectedYear ?? currentYear} onChange={(event) => {
            setSelectedYear(event.target.value || null)
            setSelectedPeriod('')
          }} />
      </div>

      <div className="finance-kpis">
        <article className="finance-kpi finance-mint">
          <div className="finance-icon"><ArrowDownLeft size={20} aria-hidden="true" /></div>
          <h2>Entradas de juros</h2>
          <strong>{money(entryInterest)}</strong>
          <span>{formatReceiptMonth(previousMonth)}</span>
          <CalculationButton metric="entries" onClick={setCalculationKey} />
        </article>

        <article className="finance-kpi finance-teal">
          <div className="finance-icon"><CalendarClock size={20} aria-hidden="true" /></div>
          <h2>Juros a receber no mês</h2>
          <strong>{money(current.forecastMonth)}</strong>
          <span>{formatReceiptDay(monthRange.start)} a {formatReceiptDay(monthRange.end)}</span>
          <CalculationButton metric="provision" onClick={setCalculationKey} />
        </article>

        <article className="finance-kpi finance-blue">
          <div className="finance-icon"><CalendarRange size={20} aria-hidden="true" /></div>
          <h2>Juros no ano</h2>
          <strong>{money(annualReceived)}</strong>
          <span>{year === currentYear ? 'Até ' + formatReceiptDay(today) : year}</span>
          <CalculationButton metric="annual" onClick={setCalculationKey} />
        </article>

        <article className="finance-kpi finance-gold">
          <div className="finance-icon"><Wallet size={20} aria-hidden="true" /></div>
          <h2>Juros acumulados</h2>
          <strong>{money(accumulated)}</strong>
          <div className="finance-card-filter">
            <select aria-label="Período dos juros acumulados" value={accumulationPeriod}
              onChange={(event) => setAccumulationPeriod(event.target.value as AccumulationPeriod)}>
              <option value="all">Total</option>
              <option value="month">Mês</option>
              <option value="year">Ano</option>
            </select>
            {accumulationPeriod === 'month' ? (
              <input aria-label="Mês final dos juros acumulados" className="finance-period-input" max={currentMonth}
                onChange={(event) => setAccumulationMonth(event.target.value || null)} type="month" value={accumulationMonth ?? currentMonth} />
            ) : null}
            {accumulationPeriod !== 'all' ? <span>Até {formatReceiptDay(accumulationRange.reference)}</span> : null}
          </div>
          <CalculationButton metric="accumulated" onClick={setCalculationKey} />
        </article>
      </div>

      <div className="finance-details">
        <section className="finance-panel" aria-labelledby="receivables-title">
          <header className="finance-panel-header">
            <h2 id="receivables-title"><ChartNoAxesCombined size={19} aria-hidden="true" /> {'Juros recebidos mês a mês em ' + year}</h2>
          </header>
          <div className="finance-chart-total" aria-live="polite">
            <span>{selectedBucket ? selectedBucket.description + ' · ' + money(selectedBucket.received) : 'Selecione um mês.'}</span>
          </div>
          <div className="finance-chart" role="group" aria-label="Juros recebidos por mês">
            {calendar.map((bucket) => (
              <button
                aria-label={bucket.description + ', ' + money(bucket.received)}
                aria-pressed={selectedPeriod === bucket.key}
                className="finance-chart-column"
                key={bucket.key}
                onClick={() => setSelectedPeriod(selectedPeriod === bucket.key ? '' : bucket.key)}
                type="button"
              >
                <span className="finance-chart-track" aria-hidden="true">
                  <span className="finance-chart-bar finance-chart-received" style={{ height: (bucket.received / maxCents * 100) + '%' }} />
                </span>
                <span>{bucket.label}</span>
              </button>
            ))}
          </div>
        </section>

        <div className="finance-portfolio-stack">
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
            <div className="finance-wallet-actions">
              <CalculationButton metric="portfolio" onClick={setCalculationKey} />
              <a className="finance-contract-link" href="#contratos">Ver contratos <ArrowRight size={15} aria-hidden="true" /></a>
            </div>
          </section>
          <ContractContacts contracts={open} today={today} onSave={onSaveContact} />
        </div>
      </div>
      {calculationKey ? <DashboardCalculation {...getCalculation(calculationKey)} onClose={() => setCalculationKey(null)} /> : null}
    </section>
  )
}
