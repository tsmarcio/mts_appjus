import { AtSign, Mail, MessageCircle } from 'lucide-react'
import visa from './dashboard-assets/visa.png'
import mastercard from './dashboard-assets/mastercard.png'
import elo from './dashboard-assets/elo.png'
import amex from './dashboard-assets/amex.png'
import './Dashboard.css'

const cards = [
  { name: 'Visa', image: visa },
  { name: 'Mastercard', image: mastercard },
  { name: 'Elo', image: elo },
  { name: 'American Express', image: amex },
]

export function WorkspaceFooter({ whatsapp, instagram, email }: { whatsapp: string; instagram: string; email: string }) {
  return (
    <footer className="workspace-footer">
      <div className="workspace-footer-brand">
        <strong>MTSInforj</strong>
        <span>Rio de Janeiro, Brasil</span>
      </div>
      <div aria-label="Contato" className="workspace-footer-links">
        <a aria-label="WhatsApp" href={whatsapp} rel="noreferrer" target="_blank"><MessageCircle size={17} aria-hidden="true" /></a>
        <a aria-label="Instagram" href={`https://www.instagram.com/${instagram.replace(/^@/, '')}/`} rel="noreferrer" target="_blank"><AtSign size={17} aria-hidden="true" /></a>
        <a aria-label="E-mail" href={`mailto:${email}`}><Mail size={17} aria-hidden="true" /></a>
      </div>
      <div className="workspace-footer-cards">
        <span>Bandeiras de cartão</span>
        <div>
          {cards.map(({ name, image }) => (
            <img alt={name} height={37} key={name} loading="lazy" src={image} width={58} />
          ))}
        </div>
      </div>
    </footer>
  )
}
