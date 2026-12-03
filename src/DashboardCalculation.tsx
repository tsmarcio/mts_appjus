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
  period: string
  total: number
  lines: CalculationLine[]
}

export function DashboardCalculation({ title, period, total, lines, onClose }: Calculation & { onClose: () => void }) {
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

  return (
    <dialog className="finance-calculation-dialog" aria-labelledby="finance-calculation-title" onClose={onClose} ref={dialog}>
      <header>
        <div>
          <h2 id="finance-calculation-title">{title}</h2>
          <p>{period}</p>
        </div>
        <button className="icon-button" aria-label="Fechar cálculo" type="button" onClick={() => dialog.current?.close()}>
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <div className="finance-calculation-total"><span>Total</span><strong>{money(total)}</strong></div>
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
                          <span>{item.date ? displayDate(item.date) : item.note}</span><span>{money(item.cents)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      ) : <p>Nenhum valor neste período.</p>}
    </dialog>
  )
}
