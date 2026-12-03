import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { X } from 'lucide-react'
import { contractFinancials, formatReceiptCents, formatReceiptDay, formatReceiptMonth, monthlyPaymentDates, parseReceiptValue, planPaymentCorrection, remainingPrincipal, sumReceipts, upcomingContractInterest, validatePayment } from './contractReceipts'
import type { ContractPayment, ContractReceipt, ReceiptContract } from './contractReceipts'
import './ContractReceipts.css'

type Props = {
  client: string
  status: 'active' | 'paused' | 'overdue' | 'closed'
  today: string
  contract: ReceiptContract
  duration: string
  onRegisterHistory?: (start: string, through: string) => Promise<string | undefined>
  onRecord: (payment: ContractPayment, correctionId?: string) => Promise<string | undefined>
  onUnpaidClosure?: (date: string | null) => Promise<string | undefined>
  onClose: () => void
}

export function ContractReceiptsDialog({ client, status, today, contract, duration, onRegisterHistory, onRecord, onUnpaidClosure, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const attempt = useRef<ContractPayment>(null)
  const schedule = status === 'active' ? upcomingContractInterest(contract, duration, today) : []
  const closing = contract.receipts.find(({ kind }) => kind === 'settlement')
  const unpaidClosure = contract.closedWithoutPaymentOn
  const lastDate = unpaidClosure ?? (closing && (closing.date ?? (
    today.startsWith(closing.month)
      ? today
      : new Date(Date.UTC(Number(closing.month.slice(0, 4)), Number(closing.month.slice(5, 7)), 0)).toISOString().slice(0, 10)
  )))
  const [date, setDate] = useState(lastDate ?? today)
  const [principal, setPrincipal] = useState('')
  const [interest, setInterest] = useState('')
  const [period, setPeriod] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [historyStart, setHistoryStart] = useState(contract.startDate)
  const [historyThrough, setHistoryThrough] = useState(today)
  const [historyError, setHistoryError] = useState('')
  const historyDates = onRegisterHistory ? monthlyPaymentDates(historyStart, historyThrough, duration) : []
  const [correctionId, setCorrectionId] = useState<string>()
  const [confirmingReversal, setConfirmingReversal] = useState(false)
  const correction = contract.receipts.find(({ id }) => id === correctionId)
  const currentBalance = remainingPrincipal(contract)
  const principalCents = parseReceiptValue(principal)
  const interestCents = parseReceiptValue(interest)
  const plan = correction ? planPaymentCorrection(contract, correction, principalCents) : undefined
  const balance = plan?.balance ?? currentBalance
  const total = principalCents + interestCents
  const months = [...new Set(contract.receipts.map(({ month }) => month))].sort().reverse()
  const years = [...new Set(months.map((month) => month.slice(0, 4)))]
  const history = [...contract.receipts].sort((a, b) =>
    (a.date ?? a.month).localeCompare(b.date ?? b.month) ||
    Number(a.kind === 'settlement') - Number(b.kind === 'settlement') ||
    (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
  let remaining = contract.principalCents
  const visibleHistory = history.map((receipt) => {
    remaining = receipt.kind === 'settlement' ? 0 : Math.max(0, remaining - receipt.principalCents)
    return { receipt, remaining }
  }).reverse().filter(({ receipt }) => receipt.month.startsWith(period))

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  function selectCorrection(receipt?: ContractReceipt, reverse = false) {
    setCorrectionId(receipt?.id)
    setConfirmingReversal(reverse)
    setPrincipal(receipt?.principalCents ? editableAmount(receipt.principalCents) : '')
    setInterest(receipt?.interestCents ? editableAmount(receipt.interestCents) : '')
    const dateForMonth = receipt && (today.startsWith(receipt.month) ? today : `${receipt.month}-01`)
    setDate(receipt ? receipt.date ?? (dateForMonth && dateForMonth > contract.startDate ? dateForMonth : contract.startDate) : lastDate ?? today)
    attempt.current = null
    setError('')
    if (receipt) requestAnimationFrame(() => dialog.current?.querySelector('.receipt-form')?.scrollIntoView({ block: 'nearest' }))
  }

  async function save(reversal = false) {
    if (pending) return
    const invalid = (value: string, cents: number) => value.trim() && !cents && !/^0+(?:[.,]0{1,2})?$/.test(value.trim())
    if (!reversal && (invalid(principal, principalCents) || invalid(interest, interestCents))) {
      setError('Confira os valores informados.')
      return
    }
    const amounts = reversal ? { principalCents: 0, interestCents: 0 } : { principalCents, interestCents }
    const paymentDate = date
    const previous = attempt.current
    const payment = previous?.date === paymentDate && previous.principalCents === amounts.principalCents && previous.interestCents === amounts.interestCents
      ? previous
      : { date: paymentDate, ...amounts, id: crypto.randomUUID() }
    const validation = reversal ? undefined : validatePayment(contract, payment, today, correction)
    if (validation) {
      setError(validation)
      return
    }
    attempt.current = payment
    setError('')
    setPending(true)
    try {
      const failure = await onRecord(payment, correction?.id)
      if (failure) setError(failure)
      else dialog.current?.close()
    } catch {
      setError('Não foi possível confirmar. Tente salvar novamente.')
    } finally {
      setPending(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirmingReversal) void save()
  }

  async function changeUnpaidClosure(closingDate: string | null) {
    if (!onUnpaidClosure || pending) return
    if (closingDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(closingDate) || closingDate < contract.startDate || closingDate > today)) {
      setError('Escolha uma data de encerramento entre o início do contrato e hoje.')
      return
    }
    const prompt = closingDate === null ? 'Reativar este contrato?' : 'Encerrar este contrato com R$ 0,00 de principal e R$ 0,00 de juros?'
    if (!window.confirm(prompt)) return
    setError('')
    setPending(true)
    try {
      const failure = await onUnpaidClosure(closingDate)
      if (failure) setError(failure)
      else dialog.current?.close()
    } catch {
      setError('Não foi possível confirmar a alteração. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  async function saveHistory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !onRegisterHistory || !historyDates.length) return
    setPending(true)
    setHistoryError('')
    try {
      const failure = await onRegisterHistory(historyStart, historyThrough)
      if (failure) setHistoryError(failure)
      else dialog.current?.close()
    } catch {
      setHistoryError('Não foi possível confirmar os juros retroativos. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  return (
    <dialog
      aria-labelledby="contract-receipts-title"
      className="receipt-dialog"
      onCancel={(event) => { if (pending) event.preventDefault() }}
      onClose={onClose}
      ref={dialog}
    >
      <div className="panel-heading">
        <div>
          <h2 id="contract-receipts-title">Pagamentos</h2>
          <p>{client}</p>
        </div>
        <button aria-label="Fechar pagamentos" className="ghost-button" disabled={pending} onClick={() => dialog.current?.close()} type="button">
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      <div aria-label="Dados e histórico do pagamento" className="receipt-dialog-content" role="region" tabIndex={0}>
        <dl className="receipt-balance">
          <div><dt>Saldo do principal</dt><dd>{formatReceiptCents(currentBalance)}</dd></div>
          <div><dt>Juros acumulados</dt><dd>{formatReceiptCents(sumReceipts(contract.receipts).interestCents)}</dd></div>
        </dl>

        {schedule.length > 0 ? (
          <details className="receipt-import" open>
            <summary>Próximos vencimentos</summary>
            <table className="receipt-interest-calendar">
              <thead><tr><th scope="col">Vencimento</th><th scope="col">Juros previstos</th></tr></thead>
              <tbody>
                {schedule.map(({ date, interest }) => (
                  <tr key={date}>
                    <td><time dateTime={date}>{formatReceiptDay(date)}</time></td>
                    <td>{formatReceiptCents(interest)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : null}

        {onRegisterHistory ? (
          <details className="receipt-import">
            <summary>Registrar juros retroativos</summary>
            <form className="receipt-form" onSubmit={saveHistory}>
              <div className="receipt-amounts">
                <label className="receipt-field">
                  Data inicial do contrato
                  <input disabled={pending} max={historyThrough} onChange={(event) => setHistoryStart(event.target.value)} required type="date" value={historyStart} />
                </label>
                <label className="receipt-field">
                  Recebimentos até
                  <input disabled={pending} min={historyStart} max={today} onChange={(event) => setHistoryThrough(event.target.value)} required type="date" value={historyThrough} />
                </label>
              </div>
              <p className="receipt-import-amount" aria-live="polite">
                {historyDates.length} {historyDates.length === 1 ? 'vencimento' : 'vencimentos'} · <strong>{formatReceiptCents(historyDates.length * contractFinancials(contract).interest30)}</strong>
              </p>
              {historyError ? <p role="alert" className="receipt-feedback">{historyError}</p> : null}
              <button className="primary-button" disabled={pending || !historyDates.length} type="submit">Registrar juros recebidos</button>
            </form>
          </details>
        ) : null}
        {correction ? (
          <button className="receipt-fill receipt-correction" disabled={pending} onClick={() => selectCorrection()} type="button">
            Cancelar edição
          </button>
        ) : null}
        {unpaidClosure && !correction ? (
          <div className="receipt-form">
            <p>Encerrado sem pagamento em {formatReceiptDay(unpaidClosure)}.</p>
            {error ? <p role="alert" className="receipt-feedback">{error}</p> : null}
            {onUnpaidClosure ? (
              <button className="ghost-button" type="button" disabled={pending} onClick={() => void changeUnpaidClosure(null)}>Reativar contrato</button>
            ) : null}
          </div>
        ) : (
        <form className="receipt-form" onChange={() => setError('')} onSubmit={handleSubmit}>
          <div className="receipt-amounts">
            {balance > 0 ? (
              <label className="receipt-field">
                Abater do saldo (R$)
                <input disabled={pending} inputMode="decimal" onChange={(event) => setPrincipal(event.target.value)} placeholder="0,00" value={principal} />
              </label>
            ) : null}
            <label className="receipt-field">
              Juros recebidos (R$)
              <input disabled={pending} inputMode="decimal" onChange={(event) => setInterest(event.target.value)} placeholder="0,00" value={interest} />
            </label>
          </div>
          <div className="receipt-date-row">
            <label className="receipt-field">
              Data do pagamento
              <input disabled={pending} max={unpaidClosure ?? (correction ? today : lastDate ?? today)} min={contract.startDate} onChange={(event) => setDate(event.target.value)} required type="date" value={date} />
            </label>
            {balance > 0 ? (
              <button
                className="receipt-fill"
                disabled={pending}
                onClick={() => {
                  setPrincipal(editableAmount(balance))
                  setError('')
                }}
                title="Preenche o saldo para revisão antes de salvar"
                type="button"
              >
                {correction ? 'Preencher saldo' : 'Quitar saldo'}
              </button>
            ) : null}
          </div>
          <dl className="receipt-totals" aria-live="polite">
            <div><dt>Total do pagamento</dt><dd>{formatReceiptCents(total)}</dd></div>
            {principalCents > 0 && principalCents <= balance ? (
              <div><dt>Saldo após pagamento</dt><dd>{formatReceiptCents(plan?.remaining ?? balance - principalCents)}</dd></div>
            ) : null}
          </dl>
          {error ? <p role="alert" className="receipt-feedback">{error}</p> : null}
          {confirmingReversal ? (
            <div className="receipt-reversal" role="group" aria-label="Confirmar estorno do pagamento">
              <p>Saldo após o estorno <strong>{formatReceiptCents(correction ? planPaymentCorrection(contract, correction, 0).remaining : currentBalance)}</strong></p>
              <button className="ghost-button" disabled={pending} onClick={() => selectCorrection()} type="button">Cancelar</button>
              <button className="primary-button" disabled={pending} onClick={() => void save(true)} type="button">
                {pending ? 'Estornando…' : 'Confirmar estorno'}
              </button>
            </div>
          ) : (
            <button className="primary-button" disabled={pending || total <= 0} type="submit">
              {pending ? 'Salvando…' : correction ? 'Salvar edição' : principalCents > 0 && principalCents === balance ? 'Registrar quitação' : 'Registrar pagamento'}
            </button>
          )}
          {onUnpaidClosure && status !== 'closed' && !correction && [principal, interest].every((value) => !value.trim() || /^0+(?:[.,]0{1,2})?$/.test(value.trim())) ? (
            <button className="ghost-button" type="button" disabled={pending} onClick={() => void changeUnpaidClosure(date)}>Encerrar sem pagamento (R$ 0,00)</button>
          ) : null}
        </form>
        )}

        {contract.receipts.length ? (
          <section aria-labelledby="receipt-history-title" className="receipt-history">
            <div className="receipt-history-heading">
              <h3 id="receipt-history-title">Pagamentos registrados</h3>
              <select aria-label="Período do histórico" value={period} onChange={(event) => setPeriod(event.target.value)}>
                <option value="">Todo o período</option>
                <optgroup label="Ano">{years.map((year) => <option key={year} value={year}>{year}</option>)}</optgroup>
                <optgroup label="Mês">{months.map((month) => <option key={month} value={month}>{formatReceiptMonth(month)}</option>)}</optgroup>
              </select>
            </div>
            <ul>
              {visibleHistory.map(({ receipt, remaining }) => (
                <li key={receipt.id}>
                  <div>
                    <span>{receipt.date ? formatReceiptDay(receipt.date) : formatReceiptMonth(receipt.month)}{receipt.kind === 'settlement' ? ' · Quitação' : ''}</span>
                    <small>{[
                      receipt.principalCents ? `Abatimento ${formatReceiptCents(receipt.principalCents)}` : '',
                      receipt.interestCents ? `Juros ${formatReceiptCents(receipt.interestCents)}` : '',
                    ].filter(Boolean).join(' · ')}</small>
                  </div>
                  <div>
                    <strong>{formatReceiptCents(receipt.principalCents + receipt.interestCents)}</strong>
                    {receipt.principalCents ? <small>Saldo {formatReceiptCents(remaining)}</small> : null}
                  </div>
                  <div className="receipt-history-actions">
                    <button className="receipt-fill" disabled={pending} onClick={() => selectCorrection(receipt)} type="button">Editar</button>
                    <button className="receipt-fill" disabled={pending} onClick={() => selectCorrection(receipt, true)} type="button">Estornar</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </dialog>
  )
}

function editableAmount(cents: number) {
  return (cents / 100).toFixed(2).replace('.', ',')
}
