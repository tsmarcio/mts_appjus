import { useState } from 'react'
import { contractFinancials, formatReceiptCents, formatReceiptDay, formatReceiptMonth, paymentCalendar } from './contractReceipts'
import type { ReceiptContract } from './contractReceipts'
import './ContractReport.css'

const statusFilters = [
  ['all', 'Todos os status'],
  ['active', 'Ativos'],
  ['paused', 'Pausados'],
  ['overdue', 'Inadimplentes'],
  ['closed', 'Encerrados'],
  ['monthly', 'Ativos do mês'],
] as const

type ReportFilter = (typeof statusFilters)[number][0]

type ReportContract = {
  id: string
  client: string
  status: Exclude<ReportFilter, 'all' | 'monthly'>
  statusLabel: string
  rate: number
  monthlyActive: boolean
  terms: ReceiptContract
}

const columns = [
  ['principal', 'Valor do contrato'],
  ['balance', 'Saldo do principal'],
  ['interest30', 'Juros 30D'],
  ['interest', 'Juros acumulados'],
  ['paidPrincipal', 'Valor integral pago'],
  ['total', 'Total recebido'],
] as const

export function ContractReport({ contracts }: { contracts: ReportContract[] }) {
  const [statusFilter, setStatusFilter] = useState<ReportFilter>('all')
  const [settlementMonth, setSettlementMonth] = useState('')
  const calendar = paymentCalendar()
  const reportDate = formatReceiptDay(calendar.dateKey)
  const filters = [
    statusFilter !== 'all' ? statusFilters.find(([key]) => key === statusFilter)?.[1] : '',
    settlementMonth ? `Quitações de ${formatReceiptMonth(settlementMonth)}` : '',
  ].filter(Boolean)
  const rows = contracts.filter((contract) =>
    statusFilter === 'all' || (statusFilter === 'monthly' ? contract.monthlyActive : contract.status === statusFilter),
  )
    .map((contract) => ({ ...contract, settlement: contract.terms.receipts.find(({ kind }) => kind === 'settlement') }))
    .filter(({ settlement }) => !settlementMonth || settlement?.month === settlementMonth)
    .sort((a, b) => a.client.localeCompare(b.client, 'pt-BR') || a.id.localeCompare(b.id))
    .map((contract) => ({ ...contract, financials: contractFinancials(contract.terms) }))

  return (
    <section className="workspace-report">
      <article className="contract-report" aria-labelledby="contract-report-title">
        <header className="contract-report-heading">
          <div>
            <h2 id="contract-report-title">Relatório de contratos</h2>
            <p aria-live="polite">
              {[reportDate, `${rows.length} ${rows.length === 1 ? 'contrato' : 'contratos'}`, ...filters].join(' · ')}
            </p>
          </div>
          <div className="contract-report-filters" role="group" aria-label="Filtros do relatório">
            <div className="contract-report-filter">
              <label htmlFor="report-status">Status</label>
              <select id="report-status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as ReportFilter)}>
                {statusFilters.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </div>
            <div className="contract-report-filter">
              <label htmlFor="report-settlement-month">Mês da quitação</label>
              <input
                id="report-settlement-month"
                type="month"
                value={settlementMonth}
                max={calendar.monthKey}
                onChange={(event) => setSettlementMonth(event.target.value)}
              />
            </div>
            {filters.length > 0 ? (
              <button className="ghost-button" type="button" onClick={() => {
                setStatusFilter('all')
                setSettlementMonth('')
              }}>Limpar filtros</button>
            ) : null}
          </div>
        </header>
        <div className="contract-report-table" tabIndex={0} role="region" aria-label="Resumo financeiro por contrato">
          <table>
            <thead>
              <tr>
                <th scope="col">Cliente</th>
                <th scope="col">Contrato</th>
                <th scope="col">Início</th>
                <th scope="col">Status</th>
                <th scope="col" className="report-amount">Taxa</th>
                {columns.map(([key, label]) => <th scope="col" className="report-amount" data-metric={key} key={key}>{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length ? rows.map(({ id, client, statusLabel, rate, terms, financials, settlement }) => (
                <tr key={id}>
                  <th scope="row">{client}</th>
                  <td className="report-nowrap">{id}</td>
                  <td className="report-nowrap">{terms.startDate ? formatReceiptDay(terms.startDate) : '—'}</td>
                  <td>{statusLabel}</td>
                  <td className="report-amount">{rate}%</td>
                  {columns.map(([key]) => (
                    <td className="report-amount" data-metric={key} key={key}>
                      {formatReceiptCents(financials[key])}
                      {key === 'paidPrincipal' && settlement ? (
                        <small className="report-settlement-date">
                          {settlement.date ? formatReceiptDay(settlement.date) : formatReceiptMonth(settlement.month)}
                        </small>
                      ) : null}
                    </td>
                  ))}
                </tr>
              )) : (
                <tr><td colSpan={columns.length + 5}>Nenhum contrato neste relatório.</td></tr>
              )}
            </tbody>
            {rows.length ? (
              <tfoot>
                <tr>
                  <th scope="row" colSpan={5}>Totais</th>
                  {columns.map(([key]) => (
                    <td className="report-amount" data-metric={key} key={key}>{formatReceiptCents(rows.reduce((sum, row) => sum + row.financials[key], 0))}</td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </article>
    </section>
  )
}
