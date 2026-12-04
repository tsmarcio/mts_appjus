import { useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowRight, CalendarClock, CalendarRange, ChartNoAxesCombined, CircleHelp, Wallet } from 'lucide-react'
import { dashboardMetrics, dashboardRange, previousDashboardMonth, receivedInterestCalendar } from './dashboardMetrics'
import { ContractContacts } from './UpcomingContacts'
import { DashboardCalculation } from './DashboardCalculation'
import type { Calculation, CalculationLine } from './DashboardCalculation'
import type { ContactContract, ContactDates } from './contractContacts'
import { formatReceiptCents as money, formatReceiptDay, remainingPrincipal } from './contractReceipts'
import './Dashboard.css'

const calculationTitles = {
  entries: 'Entradas de juros',
  provision: 'Juros a receber no mês',
  annual: 'Juros no ano',
  accumulated: 'Juros acumulados',
  chart: 'Juros recebidos mês a mês',
  portfolio: 'Carteira de contratos',
  contacts: 'Próximos contatos',
}
type CalculationKey = keyof typeof calculationTitles

const calculationExplanations: Record<CalculationKey, string> = {
  entries: 'Soma a parte de juros dos recebimentos registrados para o mês selecionado. A devolução do principal fica fora dessa soma.',
  provision: 'Soma os juros ainda a receber nos vencimentos do mês atual, dentro do prazo dos contratos ativos. Para cada contrato, calcula o saldo do principal × a taxa mensal e desconta os juros já recebidos naquele mês. Se o resultado for negativo, considera R$ 0,00.',
  annual: 'Soma os juros recebidos em todos os meses do ano selecionado. No ano atual, entram os pagamentos registrados até hoje.',
  accumulated: 'Soma todos os juros recebidos e registrados desde o início da base até hoje, inclusive de contratos encerrados. O filtro de ano não altera esse total.',
  chart: 'Cada barra soma a parte de juros dos recebimentos registrados para aquele mês do ano selecionado. Ao selecionar uma barra, esta ajuda detalha os recebimentos daquele mês.',
  portfolio: 'Soma o principal que ainda falta devolver nos contratos em aberto iniciados até hoje. De cada valor emprestado, subtrai o principal já devolvido. Ao selecionar um contrato, mostra apenas o saldo dele.',
  contacts: 'A agenda lista os vencimentos de juros pendentes dos contratos ativos e os retornos combinados de contratos em aberto. Considera hoje e os seis dias seguintes, além dos retornos em atraso, e ordena pela data mais próxima de contato.',
}

function CalculationButton({ metric, onClick }: { metric: CalculationKey; onClick: (key: CalculationKey) => void }) {
  return (
    <button className="finance-calculation-button" type="button" aria-haspopup="dialog"
      aria-label={`Como funciona: ${calculationTitles[metric]}`} onClick={() => onClick(metric)}>
      <CircleHelp size={16} aria-hidden="true" />
    </button>
  )
}

export function FinancialDashboard({ contracts, today, onSaveContact }: {
  contracts: ContactContract[]
  today: string
  onSaveContact: (id: string, dates: ContactDates) => Promise<string | undefined>
}) {
  const [selectedYear, setSelectedYear] = useState<string | null>(null)
  const [selectedEntryMonth, setSelectedEntryMonth] = useState('')
  const [contractId, setContractId] = useState('')
  const [selectedPeriod, setSelectedPeriod] = useState('')
  const [calculationKey, setCalculationKey] = useState<CalculationKey | null>(null)

  const currentMonth = today.slice(0, 7)
  const currentYear = today.slice(0, 4)
  const preferredEntryMonth = selectedEntryMonth || previousDashboardMonth(today).slice(5)
  const monthRange = dashboardRange('month', currentMonth, today)
  const yearRange = dashboardRange('year', selectedYear ?? currentYear, today)
  const year = yearRange.start.slice(0, 4)
  const current = useMemo(() => dashboardMetrics(contracts, 'all', '', today, true), [contracts, today])
  const calendar = receivedInterestCalendar(current.receivedByMonth, year)
  const annualReceived = calendar.reduce((sum, bucket) => sum + bucket.received, 0)
  const entryMonths = calendar.filter(({ key }) => key <= currentMonth)
  const entryMonth = entryMonths.find(({ key }) => key === `${year}-${preferredEntryMonth}`)
    ?? entryMonths[entryMonths.length - 1]

  const open = useMemo(() => contracts.filter(({ status, startDate }) => status !== 'closed' && (!startDate || startDate <= today))
    .map((contract) => ({
      ...contract,
      principal: remainingPrincipal({ ...contract, receipts: contract.receipts.filter(({ date, month }) => date ? date <= today : month <= today.slice(0, 7)) }),
    })).sort((a, b) => a.client.localeCompare(b.client, 'pt-BR') || a.id.localeCompare(b.id)), [contracts, today])
  const selectedContract = open.find(({ id }) => id === contractId)
  const principal = selectedContract?.principal ?? open.reduce((sum, contract) => sum + contract.principal, 0)
  const selectedBucket = calendar.find(({ key }) => key === selectedPeriod)
  const maxCents = Math.max(...calendar.map(({ received }) => received), 1)

  function getCalculation(key: CalculationKey): Omit<Calculation, 'explanation'> {
    const title = calculationTitles[key]
    const receivedLines = (include?: (month: string) => boolean): CalculationLine[] => current.interestReceipts
      .filter(({ receipt }) => !include || include(receipt.month))
      .map(({ contract, receipt }) => ({
        id: receipt.id, contract, cents: receipt.interestCents, date: receipt.date ?? receipt.month,
      }))

    switch (key) {
      case 'entries':
        return { title, period: entryMonth.description, total: entryMonth.received, lines: receivedLines((month) => month === entryMonth.key) }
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
          period: `Desde o início até ${formatReceiptDay(today)}`,
          total: current.accumulatedInterest,
          lines: receivedLines(),
        }
      case 'chart':
        return {
          title,
          period: selectedBucket?.description ?? year,
          total: selectedBucket?.received ?? annualReceived,
          lines: receivedLines((month) => selectedBucket ? month === selectedBucket.key : month.startsWith(year + '-')),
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
      case 'contacts':
        return { title }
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
          <strong aria-live="polite">{money(entryMonth.received)}</strong>
          <div className="finance-card-filter">
            <select aria-label="Mês das entradas de juros" value={entryMonth.key.slice(5)}
              onChange={(event) => setSelectedEntryMonth(event.target.value)}>
              {entryMonths.map(({ key, description }) => (
                <option key={key} value={key.slice(5)}>{description}</option>
              ))}
            </select>
          </div>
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
          <strong>{money(current.accumulatedInterest)}</strong>
          <CalculationButton metric="accumulated" onClick={setCalculationKey} />
        </article>
      </div>

      <div className="finance-details">
        <section className="finance-panel" aria-labelledby="receivables-title">
          <header className="finance-panel-header">
            <h2 id="receivables-title"><ChartNoAxesCombined size={19} aria-hidden="true" /> {'Juros recebidos mês a mês em ' + year}</h2>
            <CalculationButton metric="chart" onClick={setCalculationKey} />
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
              <CalculationButton metric="portfolio" onClick={setCalculationKey} />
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
              <a className="finance-contract-link" href="#contratos">Ver contratos <ArrowRight size={15} aria-hidden="true" /></a>
            </div>
          </section>
          <ContractContacts contracts={open} today={today} onSave={onSaveContact}
            help={<CalculationButton metric="contacts" onClick={setCalculationKey} />} />
        </div>
      </div>
      {calculationKey ? <DashboardCalculation {...getCalculation(calculationKey)}
        explanation={calculationExplanations[calculationKey]} onClose={() => setCalculationKey(null)} /> : null}
    </section>
  )
}
