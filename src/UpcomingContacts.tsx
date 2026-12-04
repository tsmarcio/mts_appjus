import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { MessageCircle } from 'lucide-react'
import { formatReceiptDay } from './contractReceipts'
import { upcomingContractContacts } from './contractContacts'
import type { ContactContract, ContactDates } from './contractContacts'

type Props = {
  contracts: ContactContract[]
  help: ReactNode
  today: string
  onSave: (contractId: string, dates: ContactDates) => Promise<string | undefined>
}

export function ContractContacts({ contracts, help, today, onSave }: Props) {
  const [editing, setEditing] = useState('')
  const [lastContact, setLastContact] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const lastContactInput = useRef<HTMLInputElement>(null)
  const upcoming = upcomingContractContacts(contracts, today)
  const selected = contracts.find(({ id }) => id === editing)

  function choose(id: string) {
    const contract = contracts.find((item) => item.id === id)
    setEditing(id)
    setLastContact(contract?.lastContactedOn ?? '')
    setFollowUp(contract?.followUpOn ?? '')
    setFeedback('')
    if (id) requestAnimationFrame(() => lastContactInput.current?.focus())
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || pending) return
    setPending(true)
    setFeedback('')
    try {
      const error = await onSave(selected.id, { lastContactedOn: lastContact || null, followUpOn: followUp || null })
      if (error) setFeedback(error)
      else {
        choose('')
        setFeedback('Contato atualizado.')
      }
    } catch {
      setFeedback('Não foi possível confirmar a atualização. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="finance-panel finance-contacts" aria-labelledby="contacts-title">
      <header className="finance-panel-header">
        <h2 id="contacts-title"><MessageCircle size={19} aria-hidden="true" /> Próximos contatos</h2>
        {help}
      </header>
      {upcoming.length ? (
        <ul className="finance-contact-list">
          {upcoming.map(({ contract, dueDate }) => (
            <li key={contract.id}>
              <div>
                <strong>{contract.client}</strong>
                {dueDate ? <span>Vencimento {formatReceiptDay(dueDate)}</span> : null}
                {contract.lastContactedOn ? <span>Último contato {formatReceiptDay(contract.lastContactedOn)}</span> : null}
                {contract.followUpOn ? (
                  <span>{contract.followUpOn < today ? 'Retorno em atraso' : 'Retorno combinado'} {formatReceiptDay(contract.followUpOn)}</span>
                ) : null}
              </div>
              <div className="finance-contact-actions">
                {contract.whatsappUrl ? (
                  <a className="ghost-button" href={contract.whatsappUrl} target="_blank" rel="noreferrer"
                    aria-label={`Abrir WhatsApp de ${contract.client} (${contract.id})`}>WhatsApp</a>
                ) : null}
                <button className="ghost-button" type="button" disabled={pending} onClick={() => choose(contract.id)}
                  aria-label={`Editar contato de ${contract.client} (${contract.id})`}>Editar contato</button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p>Nenhum contato previsto para os próximos sete dias.</p>}

      {contracts.length > 0 ? (
        <select className="finance-contact-select" aria-label="Selecionar contrato para contato" disabled={pending}
          value={selected?.id ?? ''} onChange={(event) => choose(event.target.value)}>
          <option value="">Selecionar contrato</option>
          {contracts.map(({ id, client }) => <option key={id} value={id}>{client} ({id})</option>)}
        </select>
      ) : null}

      {selected ? (
        <form className="finance-contact-form" onSubmit={save}>
          <label>Último contato
            <input ref={lastContactInput} type="date" max={today} disabled={pending} value={lastContact} onChange={(event) => setLastContact(event.target.value)} />
          </label>
          <button className="ghost-button" type="button" disabled={pending} onClick={() => setLastContact(today)}>Hoje</button>
          <label>Retorno combinado
            <input type="date" disabled={pending} value={followUp} onChange={(event) => setFollowUp(event.target.value)} />
          </label>
          <button className="ghost-button" type="submit" disabled={pending}>{pending ? 'Salvando…' : 'Salvar contato'}</button>
          <button className="ghost-button" type="button" disabled={pending} onClick={() => choose('')}>Cancelar</button>
        </form>
      ) : null}
      {feedback ? <p className="finance-contact-feedback" role="status">{feedback}</p> : null}
    </section>
  )
}
