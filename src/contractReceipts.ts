export type ReceiptKind = 'interest' | 'payment' | 'settlement'

export type ContractReceipt = {
  id: string
  month: string
  date?: string
  createdAt?: string
  kind: ReceiptKind
  previousStatus?: 'active' | 'paused' | 'overdue'
  interestCents: number
  principalCents: number
}

export type ReceiptRow = {
  id: string
  payment_month: string
  payment_date?: string | null
  created_at?: string
  kind: ReceiptKind
  interest_amount: number | string
  principal_amount: number | string
}

export type ReceiptContract = {
  startDate: string
  principalCents: number
  ratePercent: number
  receipts: ContractReceipt[]
}

export function parseReceiptValue(value: string) {
  const input = value.trim()
  const normalized = /^\d+(\.\d{1,2})?$/.test(input)
    ? input
    : /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(input)
      ? input.replaceAll('.', '').replace(',', '.')
      : ''
  const cents = Math.round(Number(normalized) * 100)
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 99_999_999_999_999 ? cents : 0
}

const brasiliaCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function paymentCalendar(now = new Date()) {
  const parts = Object.fromEntries(brasiliaCalendar.formatToParts(now).map(({ type, value }) => [type, value]))
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    monthKey: `${parts.year}-${parts.month}`,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  }
}

export const formatReceiptCents = (cents: number) => currency.format(cents / 100)
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const monthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const formatReceiptMonth = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`))
const dayFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' })
export const formatReceiptDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`))

export function normalizeReceipt(row: ReceiptRow): ContractReceipt {
  return {
    id: row.id,
    month: row.payment_month.slice(0, 7),
    date: row.payment_date ?? undefined,
    createdAt: row.created_at,
    kind: row.kind,
    interestCents: Math.round(Number(row.interest_amount) * 100),
    principalCents: Math.round(Number(row.principal_amount) * 100),
  }
}

export function sumReceipts(receipts: ContractReceipt[]) {
  let interestCents = 0
  let principalCents = 0
  for (const receipt of receipts) {
    interestCents += receipt.interestCents
    principalCents += receipt.principalCents
  }
  return { interestCents, principalCents, totalCents: interestCents + principalCents }
}

export function remainingPrincipal(contract: ReceiptContract, principalPaid = sumReceipts(contract.receipts).principalCents) {
  if (contract.receipts.some(({ kind }) => kind === 'settlement')) return 0
  return Math.max(0, contract.principalCents - principalPaid)
}

export function monthlyDueDay(year: number, month: number, startDay: number) {
  return Math.min(startDay, new Date(Date.UTC(year, month, 0)).getUTCDate())
}

export function monthlyPaymentDates(start: string, through: string, duration: string) {
  if (!start || !through || through <= start) return []
  const [year, month, day] = start.split('-').map(Number)
  const [throughYear, throughMonth] = through.split('-').map(Number)
  const startMonth = year * 12 + month - 1
  const elapsed = throughYear * 12 + throughMonth - 1 - startMonth
  const count = duration === 'indefinite' ? elapsed : Math.min(elapsed, Number(duration))
  if (!Number.isInteger(count) || count <= 0) return []

  return Array.from({ length: count }, (_, index) => {
    const nextMonth = startMonth + index + 1
    const nextYear = Math.floor(nextMonth / 12)
    const monthNumber = nextMonth % 12 + 1
    const dueDay = monthlyDueDay(nextYear, monthNumber, day)
    return `${String(nextYear).padStart(4, '0')}-${String(monthNumber).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`
  }).filter((date) => date <= through)
}

export function createLocalInterestReceipts(dates: string[], interestCents: number): ContractReceipt[] {
  const createdAt = new Date().toISOString()
  return dates.map((date) => ({
    id: crypto.randomUUID(),
    date,
    month: date.slice(0, 7),
    createdAt,
    principalCents: 0,
    interestCents,
    kind: 'payment',
  }))
}

function monthlyInterestCents(balance: number, ratePercent: number) {
  const basisPoints = Math.round(ratePercent * 100)
  return Number.isSafeInteger(balance) && Number.isSafeInteger(basisPoints) && basisPoints >= 0
    ? Number((BigInt(balance) * BigInt(basisPoints) + 5000n) / 10000n)
    : 0
}

export function accruedContractInterest(contract: ReceiptContract, duration: string, closed: boolean, today: string, includeSchedule = false) {
  const installments: { date: string; interest: number; upcoming: boolean }[] = []
  const available = contract.receipts.filter(({ date, month }) => date ? date <= today : month <= today.slice(0, 7))
  const received = sumReceipts(available).interestCents
  const settlement = available.find(({ kind }) => kind === 'settlement')
  if (closed && !settlement) return { accrued: undefined, received, unpaid: 0, installments }

  const settlementDay = settlement && (settlement.date ?? monthEndDate(settlement.month))
  const through = settlementDay && settlementDay < today ? settlementDay : today
  const reductions = available
    .filter(({ principalCents }) => principalCents > 0)
    .map(({ date, month, principalCents }) => ({ date: date ?? monthEndDate(month), principalCents }))
    .sort((a, b) => a.date.localeCompare(b.date))

  let balance = contract.principalCents
  let accrued = 0
  let nextReduction = 0
  const [year, month] = today.split('-').map(Number)
  const lastMonth = includeSchedule && !closed && !settlement
    ? new Date(Date.UTC(year, month + 3, 0)).toISOString().slice(0, 10)
    : through
  let upcomingCount = 0
  for (const due of monthlyPaymentDates(contract.startDate, lastMonth, duration)) {
    while (nextReduction < reductions.length && reductions[nextReduction].date < due) {
      balance = Math.max(0, balance - reductions[nextReduction].principalCents)
      nextReduction++
    }
    const interest = monthlyInterestCents(balance, contract.ratePercent)
    const upcoming = due > through
    if (upcoming && ++upcomingCount > 3) break
    if (!upcoming) accrued += interest
    if (includeSchedule) installments.push({ date: due, interest, upcoming })
  }
  return { accrued, received, unpaid: closed || settlement ? 0 : Math.max(0, accrued - received), installments }
}

function monthEndDate(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  return `${month}-${monthlyDueDay(year, monthNumber, 31)}`
}

export function contractFinancials(contract: ReceiptContract) {
  const { interestCents, principalCents, totalCents } = sumReceipts(contract.receipts)
  const balance = remainingPrincipal(contract, principalCents)
  const paidPrincipal = balance === 0 ? principalCents : 0
  return {
    interest30: monthlyInterestCents(balance, contract.ratePercent),
    interest: interestCents,
    principal: contract.principalCents,
    balance,
    paidPrincipal,
    total: totalCents,
  }
}

export type ContractPayment = { date: string; principalCents: number; interestCents: number; id: string }

export function planPaymentCorrection(contract: ReceiptContract, original: ContractReceipt, principalCents: number) {
  const closing = contract.receipts.find(({ kind }) => kind === 'settlement')
  const otherReceipts = contract.receipts.filter(({ id }) => id !== original.id)
  const balance = Math.max(0, contract.principalCents - sumReceipts(otherReceipts).principalCents)
  const retained = closing && closing.id !== original.id &&
    (principalCents === original.principalCents || principalCents === balance) ? closing : undefined
  const receipts = closing && !retained
    ? otherReceipts.map((receipt) => receipt.id === closing.id
      ? { ...receipt, kind: 'payment' as const, previousStatus: undefined }
      : receipt)
    : otherReceipts
  return { balance, closing, retained, receipts, remaining: retained ? 0 : Math.max(0, balance - principalCents) }
}

export function validatePayment(contract: ReceiptContract, payment: ContractPayment, today = paymentCalendar().dateKey, original?: ContractReceipt) {
  const { date, principalCents, interestCents } = payment
  const correction = original ? planPaymentCorrection(contract, original, principalCents) : undefined
  const closing = correction ? correction.retained : contract.receipts.find(({ kind }) => kind === 'settlement')
  const balance = correction?.balance ?? remainingPrincipal(contract)
  const total = principalCents + interestCents
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < contract.startDate || date > today) {
    return 'Escolha uma data entre o início do contrato e hoje.'
  }
  if (total <= 0 || total > 99_999_999_999_999) return 'Informe um valor de pagamento válido.'
  if (principalCents > balance) return 'O abatimento deve ser de até o valor do saldo.'
  if (closing && (closing.date ? date > closing.date : date.slice(0, 7) > closing.month)) {
    return 'Escolha uma data até a quitação do contrato.'
  }
  if (!closing && principalCents > 0 && principalCents === balance && (correction?.receipts ?? contract.receipts).some((receipt) =>
    receipt.month > date.slice(0, 7) || (receipt.date && receipt.date > date))) {
    return 'A quitação deve ocorrer na data do último pagamento ou depois.'
  }
}
