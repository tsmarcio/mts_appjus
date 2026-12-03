import { contractFinancials, monthlyDueDay, sumReceipts } from './contractReceipts.ts'
import type { ContractReceipt, ReceiptContract } from './contractReceipts.ts'

const dayLength = 86_400_000
const isoDate = (day: number) => new Date(day * dayLength).toISOString().slice(0, 10)
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / dayLength
const shortMonth = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' })
const fullMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function previousDashboardMonth(today: string) {
  return isoDate(dayNumber(`${today.slice(0, 7)}-01`) - 1).slice(0, 7)
}

export type DashboardContract = ReceiptContract & {
  status: 'active' | 'paused' | 'overdue' | 'closed'
  duration: string
  statusEvents?: { id: number; date: string; status: DashboardContract['status'] }[]
}

export type DashboardPeriod = 'day' | 'month' | 'year' | 'all'

export function currentPeriodValue(period: DashboardPeriod, today: string) {
  return period === 'day' ? today : period === 'month' ? today.slice(0, 7) : today.slice(0, 4)
}

export function dashboardRange(period: DashboardPeriod, chosen: string, today: string) {
  if (period === 'all') return { start: '', end: today, reference: today }

  const current = currentPeriodValue(period, today)
  const startFor = (value: string) => period === 'day' ? value : period === 'month' ? `${value}-01` : `${value}-01-01`
  const candidate = dayNumber(startFor(chosen))
  const value = chosen.length === current.length && Number.isFinite(candidate) && isoDate(candidate) === startFor(chosen) && chosen <= current
    ? chosen
    : current
  const start = startFor(value)
  const nextMonth = new Date(`${start}T00:00:00Z`)
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1)
  const end = period === 'day' ? start
    : period === 'year' ? `${value}-12-31` : isoDate(nextMonth.getTime() / dayLength - 1)
  return { start, end, reference: end < today ? end : today }
}

type ForecastBucket = { label: string; description: string; start: number; end: number; cents: number }

function monthBuckets(from: number, through: number): ForecastBucket[] {
  const buckets: ForecastBucket[] = []
  let start = from
  while (start <= through) {
    const date = new Date(start * dayLength)
    const endOfMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0) / dayLength
    const end = Math.min(endOfMonth, through)
    buckets.push({
      label: shortMonth.format(date).replace('.', ''),
      description: fullMonth.format(date),
      start,
      end,
      cents: 0,
    })
    start = end + 1
  }
  return buckets
}

function paymentBy(receipt: ContractReceipt, reference: string, today: string) {
  if (receipt.date) return receipt.date <= reference

  const referenceMonth = reference.slice(0, 7)
  if (receipt.month !== referenceMonth) return receipt.month < referenceMonth
  const [year, month, day] = reference.split('-').map(Number)
  return reference === today || day === monthlyDueDay(year, month, 31)
}

export function dashboardMetrics<T extends DashboardContract>(
  contracts: T[],
  period: DashboardPeriod,
  value: string,
  today: string,
  includeElapsedMonth = false,
) {
  const range = dashboardRange(period, value, today)
  const forecastStart = dayNumber(range.reference)
  const forecast30End = forecastStart + 29
  const forecastEnd = forecastStart + 364
  const monthRange = dashboardRange('month', range.reference.slice(0, 7), today)
  const months = monthBuckets(includeElapsedMonth ? dayNumber(monthRange.start) : forecastStart, forecastEnd)
  const statuses = {
    active: { count: 0, cents: 0 },
    paused: { count: 0, cents: 0 },
    overdue: { count: 0, cents: 0 },
    closed: { count: 0, cents: 0 },
  }
  const receivedInPeriod: ContractReceipt[] = []
  const receivedByMonth = new Map<string, number>()
  const interestReceipts: { contract: T; receipt: ContractReceipt }[] = []
  const monthProvision: { contract: T; date: string; cents: number; balance: number; paid: number }[] = []
  let accumulatedInterest = 0
  let outstandingPrincipal = 0
  let newContracts = 0
  let principalReleased = 0
  let forecast = 0
  let forecast30 = 0
  let estimatedStatuses = false

  for (const contract of contracts) {
    const receipts = contract.receipts.filter((receipt) => paymentBy(receipt, range.reference, today))
    for (const receipt of receipts) {
      accumulatedInterest += receipt.interestCents
      if (receipt.interestCents > 0) interestReceipts.push({ contract, receipt })
      receivedByMonth.set(receipt.month, (receivedByMonth.get(receipt.month) ?? 0) + receipt.interestCents)
      if (receipt.date ? receipt.date >= range.start : period !== 'day' && receipt.month >= range.start.slice(0, 7)) {
        receivedInPeriod.push(receipt)
      }
    }

    if (!contract.startDate || contract.startDate > range.reference) continue
    if (contract.startDate >= range.start) {
      newContracts++
      principalReleased += contract.principalCents
    }

    const closedWithoutPaymentOn = contract.closedWithoutPaymentOn && contract.closedWithoutPaymentOn <= range.reference
      ? contract.closedWithoutPaymentOn : undefined
    const settled = Boolean(closedWithoutPaymentOn) || receipts.some(({ kind }) => kind === 'settlement')
    const closesLater = contract.status === 'closed' && !settled &&
      (Boolean(contract.closedWithoutPaymentOn) || contract.receipts.some(({ kind }) => kind === 'settlement'))
    const history = contract.statusEvents ?? []
    let historical: (typeof history)[number] | undefined
    for (const event of history) {
      if (event.date <= range.reference && (!historical || event.date > historical.date ||
        (event.date === historical.date && event.id > historical.id))) historical = event
    }
    const unknown = range.reference < today && !settled && !historical
    if (unknown) estimatedStatuses = true
    const status = settled ? 'closed' : historical?.status ?? (unknown && history.length > 0 || closesLater ? 'active' : contract.status)
    const breakdown = statuses[status]
    if (!breakdown) continue
    const financials = contractFinancials({ ...contract, receipts, closedWithoutPaymentOn })
    breakdown.count++
    breakdown.cents += status === 'closed' ? financials.total : financials.balance
    if (status !== 'closed') outstandingPrincipal += financials.balance
    if (status !== 'active' || financials.interest30 <= 0) continue

    const start = new Date(`${contract.startDate}T00:00:00Z`)
    const startMonth = start.getUTCFullYear() * 12 + start.getUTCMonth()
    const term = contract.duration === 'indefinite' ? Infinity : Number(contract.duration)
    const paidInterestByMonth = new Map<string, number>()
    for (const { month, interestCents } of receipts) {
      paidInterestByMonth.set(month, (paidInterestByMonth.get(month) ?? 0) + interestCents)
    }

    for (const bucket of months) {
      const monthDate = new Date(bucket.start * dayLength)
      const year = monthDate.getUTCFullYear()
      const month = monthDate.getUTCMonth()
      const cycle = year * 12 + month - startMonth
      if (cycle < 1 || cycle > term) continue
      const dueDay = Date.UTC(year, month, monthlyDueDay(year, month + 1, start.getUTCDate())) / dayLength
      if (dueDay < bucket.start || dueDay > bucket.end) continue
      const paid = paidInterestByMonth.get(isoDate(bucket.start).slice(0, 7)) ?? 0
      const expected = Math.max(0, financials.interest30 - paid)
      bucket.cents += expected
      if (bucket === months[0] && expected > 0) {
        monthProvision.push({ contract, date: isoDate(dueDay), cents: expected, balance: financials.balance, paid })
      }
      if (dueDay >= forecastStart) {
        forecast += expected
        if (dueDay <= forecast30End) forecast30 += expected
      }
    }
  }

  return {
    range, received: sumReceipts(receivedInPeriod), accumulatedInterest, outstandingPrincipal,
    newContracts, principalReleased, forecast, forecastThrough: isoDate(forecastEnd),
    forecast30, forecast30Through: isoDate(forecast30End), months, statuses, estimatedStatuses,
    receivedByMonth,
    interestReceipts,
    monthProvision,
    forecastMonthEnd: monthRange.end,
    forecastMonth: months[0]?.cents ?? 0,
  }
}

export function receivedInterestCalendar(receivedByMonth: ReadonlyMap<string, number>, year: string) {
  return Array.from({ length: 12 }, (_, index) => {
    const key = `${year}-${String(index + 1).padStart(2, '0')}`
    const date = new Date(`${key}-01T00:00:00Z`)
    return {
      key,
      label: shortMonth.format(date).replace('.', ''),
      description: fullMonth.format(date),
      received: receivedByMonth.get(key) ?? 0,
    }
  })
}
