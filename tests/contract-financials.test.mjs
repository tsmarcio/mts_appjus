import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accruedContractInterest, contractFinancials, monthlyPaymentDates, planPaymentCorrection, validatePayment } from '../src/contractReceipts.ts'
import { dashboardMetrics, dashboardRange, interestCalendar } from '../src/dashboardMetrics.ts'

const base = { startDate: '2025-01-31', principalCents: 350000, ratePercent: 30, receipts: [] }
const receipt = (id, date, principalCents, interestCents, kind = 'payment') => ({
  id, date, month: date.slice(0, 7), principalCents, interestCents, kind,
})

test('retroactive installments use month ends and respect the fixed term', () => {
  assert.deepEqual(monthlyPaymentDates('2024-01-31', '2024-05-31', '2'), ['2024-02-29', '2024-03-31'])
  assert.deepEqual(monthlyPaymentDates(base.startDate, '2025-03-30', 'indefinite'), ['2025-02-28'])
})

test('accrued interest counts all due cycles on an open contract independently of payments', () => {
  const paula = {
    startDate: '2026-04-30', principalCents: 45000, ratePercent: 30,
    receipts: [receipt('may', '2026-05-30', 0, 12000)],
  }
  assert.deepEqual(accruedContractInterest(paula, 'indefinite', false, '2026-12-02'),
    { accrued: 94500, received: 12000, unpaid: 82500, installments: [] })
  assert.deepEqual(accruedContractInterest(paula, '3', false, '2026-12-02'),
    { accrued: 40500, received: 12000, unpaid: 28500, installments: [] })
  const schedule = accruedContractInterest(paula, 'indefinite', false, '2026-12-02', true)
  assert.equal(schedule.accrued, 94500)
  assert.deepEqual(schedule.installments.filter(({ upcoming }) => upcoming), [
    { date: '2026-12-30', interest: 13500, upcoming: true },
    { date: '2027-01-30', interest: 13500, upcoming: true },
    { date: '2027-02-28', interest: 13500, upcoming: true },
  ])
  assert.equal(accruedContractInterest(paula, '7', false, '2026-12-02', true).installments.length, 7)
})

test('accrued interest lowers the balance after each abatement and stops on the settlement date', () => {
  const contract = {
    ...base, receipts: [
      receipt('partial', '2025-02-28', 100000, 2000),
      receipt('settlement', '2025-04-30', 250000, 5000, 'settlement'),
    ],
  }
  assert.deepEqual(accruedContractInterest(contract, 'indefinite', true, '2025-09-30'),
    { accrued: 255000, received: 7000, unpaid: 0, installments: [] })
  assert.deepEqual(accruedContractInterest({ ...base, receipts: [] }, 'indefinite', true, '2025-09-30'),
    { accrued: undefined, received: 0, unpaid: 0, installments: [] })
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

test('monthly projections end at month-end and yearly totals pair recorded interest with the current year remainder', () => {
  const active = {
    ...base, status: 'active', duration: 'indefinite',
    receipts: [receipt('dec25', '2025-12-31', 0, 1000), receipt('nov26', '2026-11-30', 20000, 3000)],
  }
  const today = '2026-11-29'
  const metrics = dashboardMetrics([active], 'all', '', today, true)
  assert.equal(metrics.forecastMonthEnd, '2026-11-30')
  assert.equal(metrics.forecastMonth, 105000)
  assert.equal(metrics.accumulatedInterest, 1000)
  const prior = interestCalendar(metrics, '2025', today)
  assert.deepEqual(prior[11], { key: '2025-12', label: 'dez', description: 'dezembro de 2025', received: 1000, expected: 0 })
  const current = interestCalendar(metrics, '2026', today)
  assert.equal(current.length, 12)
  assert.equal(current.reduce((total, { expected }) => total + expected, 0), 210000)
  assert.deepEqual(interestCalendar(metrics, '', today).map(({ key, received, expected }) => [key, received, expected]),
    [['2025', 1000, 0], ['2026', 0, 210000]])
})
