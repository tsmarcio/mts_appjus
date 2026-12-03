import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contractFinancials, monthlyPaymentDates, planPaymentCorrection, upcomingContractInterest, validatePayment } from '../src/contractReceipts.ts'
import { dashboardMetrics, dashboardRange, previousDashboardMonth, receivedInterestCalendar } from '../src/dashboardMetrics.ts'
import { upcomingContractContacts } from '../src/contractContacts.ts'

const base = { startDate: '2025-01-31', principalCents: 350000, ratePercent: 30, receipts: [] }
const receipt = (id, date, principalCents, interestCents, kind = 'payment') => ({
  id, date, month: date.slice(0, 7), principalCents, interestCents, kind,
})

test('retroactive installments use month ends and respect the fixed term', () => {
  assert.deepEqual(monthlyPaymentDates('2024-01-31', '2024-05-31', '2'), ['2024-02-29', '2024-03-31'])
  assert.deepEqual(monthlyPaymentDates(base.startDate, '2025-03-30', 'indefinite'), ['2025-02-28'])
})

test('contact agenda includes due today and scheduled returns, skips paid and closed agreements', () => {
  const active = { ...base, duration: 'indefinite', status: 'active', startDate: '2025-01-02' }
  const agenda = upcomingContractContacts([
    { ...active, id: 'today', client: 'Hoje' },
    { ...active, id: 'paid', client: 'Já recebeu', receipts: [receipt('dec', '2026-12-02', 0, 105000)] },
    { ...active, id: 'overdue', client: 'Retorno atrasado', startDate: '2025-01-30', followUpOn: '2026-11-30' },
    { ...active, id: 'edge', client: 'Último dia', startDate: '2025-01-08' },
    { ...active, id: 'later', client: 'Fora da semana', startDate: '2025-01-09' },
    { ...active, id: 'closed', client: 'Encerrado', status: 'closed', followUpOn: '2026-12-02' },
  ], '2026-12-02')
  assert.deepEqual(agenda.map(({ contract, dueDate, nextContact }) => [contract.id, dueDate, nextContact]), [
    ['overdue', undefined, '2026-11-30'], ['today', '2026-12-02', '2026-12-02'], ['edge', '2026-12-08', '2026-12-08'],
  ])
})

test('recorded interest is the only accumulated total and future amounts stay separate', () => {
  const paula = {
    startDate: '2026-04-30', principalCents: 45000, ratePercent: 30,
    receipts: [receipt('may', '2026-05-30', 0, 12000)],
  }
  assert.equal(contractFinancials(paula).interest, 12000)
  assert.deepEqual(upcomingContractInterest(paula, 'indefinite', '2026-12-02'), [
    { date: '2026-12-30', interest: 13500 },
    { date: '2027-01-30', interest: 13500 },
    { date: '2027-02-28', interest: 13500 },
  ])
  assert.deepEqual(upcomingContractInterest(paula, '7', '2026-12-02'), [])
})

test('upcoming interest accounts for capital reductions and early payments and stops after settlement', () => {
  const contract = {
    ...base, receipts: [
      receipt('partial', '2025-02-28', 100000, 2000),
      receipt('early', '2025-03-15', 0, 10000),
    ],
  }
  assert.deepEqual(upcomingContractInterest(contract, 'indefinite', '2025-03-17')[0], { date: '2025-03-31', interest: 65000 })
  const closed = { ...contract, receipts: [...contract.receipts, receipt('settlement', '2025-04-30', 250000, 5000, 'settlement')] }
  assert.deepEqual(upcomingContractInterest(closed, 'indefinite', '2025-09-30'), [])
})

test('partial settlement, full settlement, and reversing principal reconcile cash and balance', () => {
  const partial = receipt('partial', '2025-02-28', 100000, 10000)
  const settlement = receipt('settlement', '2025-03-31', 250000, 2500, 'settlement')
  const open = { ...base, receipts: [partial] }
  assert.deepEqual(contractFinancials(open), {
    principal: 350000, balance: 250000, interest30: 75000, interest: 10000, paidPrincipal: 0, total: 110000,
  })
  assert.ok(validatePayment(open, { ...settlement, principalCents: 250001 }, '2025-03-31'))
  assert.equal(validatePayment(open, settlement, '2025-03-31'), undefined)

  const closed = { ...base, receipts: [partial, settlement] }
  assert.equal(contractFinancials(closed).balance, 0)
  assert.equal(contractFinancials(closed).total, 362500)
  const reversal = planPaymentCorrection(closed, partial, 0)
  assert.equal(reversal.receipts[0].kind, 'payment')
  assert.equal(contractFinancials({ ...base, receipts: reversal.receipts }).balance, 100000)
})

test('closing without payment removes the balance and preserves cash and its historical position', () => {
  const payment = receipt('partial', '2025-02-28', 100000, 10000)
  const contract = { ...base, duration: 'indefinite', status: 'closed', closedWithoutPaymentOn: '2025-03-31', receipts: [payment] }
  assert.deepEqual(contractFinancials(contract), {
    principal: 350000, balance: 0, interest30: 0, interest: 10000, paidPrincipal: 0, total: 110000,
  })
  assert.equal(dashboardMetrics([contract], 'month', '2025-02', '2026-12-02').outstandingPrincipal, 250000)
  assert.equal(dashboardMetrics([contract], 'month', '2025-03', '2026-12-02').outstandingPrincipal, 0)
})

test('historical projections use the latest status on the reference date', () => {
  const contract = {
    ...base, status: 'active', duration: 'indefinite',
    statusEvents: [
      { id: 1, date: '2025-01-31', status: 'active' },
      { id: 2, date: '2025-03-04', status: 'paused' },
      { id: 4, date: '2025-06-05', status: 'active' },
      { id: 3, date: '2025-06-05', status: 'overdue' },
    ],
  }
  const paused = dashboardMetrics([contract], 'month', '2025-03', '2026-12-01')
  const active = dashboardMetrics([contract], 'day', '2025-06-05', '2026-12-01')
  assert.equal(paused.statuses.paused.count, 1)
  assert.equal(paused.outstandingPrincipal, base.principalCents)
  assert.equal(paused.forecast, 0)
  assert.equal(paused.estimatedStatuses, false)
  assert.equal(active.statuses.active.count, 1)
  assert.ok(active.forecast > 0)
  assert.equal(dashboardMetrics([{ ...contract, statusEvents: contract.statusEvents.slice(1) }], 'month', '2025-02', '2026-12-01').estimatedStatuses, true)
})

test('month and day filters preserve cash dates and exclude undated historical records from day totals', () => {
  const actual = receipt('dated', '2025-02-28', 100000, 5000)
  const legacy = { ...receipt('legacy', '2025-02', 0, 2500, 'interest'), date: undefined }
  const contract = { ...base, status: 'active', duration: 'indefinite', receipts: [actual, legacy] }
  const monthly = dashboardMetrics([contract], 'month', '2025-02', '2026-12-01')
  const daily = dashboardMetrics([contract], 'day', actual.date, '2026-12-01')
  assert.equal(monthly.received.totalCents, 107500)
  assert.equal(daily.received.totalCents, 105000)
  assert.equal(monthly.outstandingPrincipal, 250000)
  assert.equal(monthly.range.reference, '2025-02-28')
  assert.deepEqual(dashboardRange('month', '', '2026-12-01'), { start: '2026-12-01', end: '2026-12-31', reference: '2026-12-01' })
})

test('the 30-day forecast includes both endpoints and excludes later, paused, and already paid interest', () => {
  const active = { ...base, status: 'active', duration: 'indefinite' }
  const results = dashboardMetrics([
    { ...active, startDate: '2025-01-02', receipts: [receipt('partial-interest', '2026-12-02', 0, 15000)] },
    { ...active, startDate: '2025-01-31' },
    { ...active, startDate: '2026-12-01' },
    { ...active, startDate: '2025-01-15', status: 'paused' },
    { ...active, startDate: '2025-01-15', status: 'closed', receipts: [receipt('settled', '2026-12-01', 350000, 0, 'settlement')] },
  ], 'month', '', '2026-12-02')
  assert.equal(results.forecast30Through, '2026-12-31')
  assert.equal(results.forecast30, 195000)
  assert.ok(results.forecast > results.forecast30)
  assert.equal(results.received.totalCents, 365000)
  assert.equal(results.accumulatedInterest, 15000)
})

test('month provisions cover the whole current month and annual data contains only receipts', () => {
  const active = {
    ...base, startDate: '2025-01-15', status: 'active', duration: 'indefinite',
    receipts: [receipt('dec25', '2025-12-15', 0, 1000), receipt('nov26', '2026-11-16', 0, 3000),
      receipt('future', '2026-11-30', 20000, 10000)],
  }
  const today = '2026-11-29'
  const metrics = dashboardMetrics([active], 'all', '', today, true)
  assert.equal(metrics.forecastMonthEnd, '2026-11-30')
  assert.equal(metrics.forecastMonth, 102000)
  assert.deepEqual(metrics.monthProvision.map(({ date, cents, balance, paid }) => [date, cents, balance, paid]),
    [['2026-11-15', 102000, 350000, 3000]])
  assert.equal(metrics.accumulatedInterest, 4000)
  assert.deepEqual(metrics.interestReceipts.map(({ receipt }) => receipt.id), ['dec25', 'nov26'])
  assert.equal(metrics.interestReceipts.reduce((sum, { receipt }) => sum + receipt.interestCents, 0), metrics.accumulatedInterest)
  const prior = receivedInterestCalendar(metrics.receivedByMonth, '2025')
  assert.deepEqual(prior[11], { key: '2025-12', label: 'dez', description: 'dezembro de 2025', received: 1000 })
  const current = receivedInterestCalendar(metrics.receivedByMonth, '2026')
  assert.equal(current.length, 12)
  assert.equal(current.reduce((total, { received }) => total + received, 0), 3000)
  assert.equal(previousDashboardMonth('2027-01-01'), '2026-12')
  assert.equal(previousDashboardMonth(today), '2026-10')
})
