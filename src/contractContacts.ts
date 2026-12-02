import { upcomingContractInterest } from './contractReceipts.ts'
import type { DashboardContract } from './dashboardMetrics.ts'

export type ContactDates = { lastContactedOn: string | null; followUpOn: string | null }
export type ContactContract = DashboardContract & Partial<ContactDates> & { id: string; client: string; whatsappUrl?: string }

export function upcomingContractContacts(contracts: ContactContract[], today: string) {
  const limit = new Date(`${today}T00:00:00Z`)
  limit.setUTCDate(limit.getUTCDate() + 6)
  const through = limit.toISOString().slice(0, 10)

  return contracts.flatMap((contract) => {
    if (contract.status === 'closed' || contract.startDate > today) return []
    const next = contract.status === 'active' ? upcomingContractInterest(contract, contract.duration, today, true)[0] : undefined
    const dueDate = next && next.date <= through ? next.date : undefined
    const followUpDate = contract.followUpOn && contract.followUpOn <= through ? contract.followUpOn : undefined
    const nextContact = dueDate && followUpDate ? (dueDate < followUpDate ? dueDate : followUpDate) : dueDate ?? followUpDate
    return nextContact ? [{ contract, dueDate, nextContact }] : []
  }).sort((a, b) => a.nextContact.localeCompare(b.nextContact) || a.contract.client.localeCompare(b.contract.client, 'pt-BR'))
}
