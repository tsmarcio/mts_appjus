import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { formatReceiptCents as money, formatReceiptDay, formatReceiptMonth } from './contractReceipts'

export type CalculationLine = {
  id: string
  contract: { id: string; client: string }
  cents: number
  date?: string
  note?: string
}

export type Calculation = {
  title: string
  explanation: string
  period?: string
  total?: number
  lines?: CalculationLine[]
}

export function DashboardCalculation({ title, explanation, period, total, lines = [], onClose }: Calculation & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const groups = new Map<string, CalculationLine[]>()
  for (const line of lines) {
    const group = groups.get(line.contract.id) ?? []
    group.push(line)
    groups.set(line.contract.id, group)
  }
  const displayDate = (date: string) => date.length === 7 ? formatReceiptMonth(date) : formatReceiptDay(date)

  useEffect(() => {
    const current = dialog.current
    if (current && !current.open) current.showModal()
  }, [])

  function closeCalculation() {
    dialog.current?.close()
    onClose()
  }

  return (
    <dialog className="finance-calculation-dialog" aria-labelledby="finance-calculation-title" onClose={onClose} ref={dialog}>
      <header>
        <div>
          <h2 id="finance-calculation-title">{title}</h2>
          {period ? <p>{period}</p> : null}
        </div>
        <button className="icon-button" aria-label="Fechar cálculo" type="button" onClick={closeCalculation}>
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <p className="finance-calculation-explanation">{explanation}</p>
      {total === undefined ? null : (
        <div className="finance-calculation-total"><span>Total</span><strong>{money(total)}</strong></div>
      )}
      {lines.length ? (
        <ul className="finance-calculation-list">
          {[...groups.values()].sort((a, b) => a[0].contract.client.localeCompare(b[0].contract.client, 'pt-BR')).map((items) => {
            const first = items[0]
            const name = <span>{first.contract.client} <small>{first.contract.id}</small></span>
            return (
              <li key={first.contract.id}>
                {items.length === 1 ? (
                  <>
                    <div className="finance-calculation-row">{name}<strong>{money(first.cents)}</strong></div>
                    {first.date || first.note ? <small>{[first.date && displayDate(first.date), first.note].filter(Boolean).join(' · ')}</small> : null}
                  </>
                ) : (
                  <details>
                    <summary>
                      <span className="finance-calculation-row">{name}<strong>{money(items.reduce((sum, item) => sum + item.cents, 0))}</strong></span>
                    </summary>
                    <ul className="finance-calculation-payments">
                      {[...items].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).map((item) => (
                        <li className="finance-calculation-row" key={item.id}>
                          <span>{[item.date && displayDate(item.date), item.note].filter(Boolean).join(' · ')}</span><span>{money(item.cents)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      ) : total === undefined ? null : <p>Nenhum valor neste período.</p>}
    </dialog>
  )
}
