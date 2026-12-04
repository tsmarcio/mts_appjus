import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  SlidersHorizontal,
  MessageCircle,
  Copy,
  Pencil,
  Phone,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'
import './App.css'
import './ContractsWorkspace.css'
import { ContractPagination } from './ContractPagination'
import { ContractReceiptsDialog } from './ContractReceiptsDialog'
import { ContractReport } from './ContractReport'
import { contractFinancials, createLocalInterestReceipts, formatReceiptCents, formatReceiptDay, monthlyPaymentDates, normalizeReceipt, parseReceiptValue, paymentCalendar, planPaymentCorrection, remainingPrincipal, sumReceipts, validatePayment } from './contractReceipts'
import type { ContractPayment, ContractReceipt, ReceiptRow } from './contractReceipts'
import { FormField } from './FormField'
import { WorkspaceNavigation } from './Navigation'
import { FinancialDashboard } from './FinancialDashboard'
import { HealthNotice } from './HealthNotice'
import type { ContactDates } from './contractContacts'
import { WorkspaceFooter } from './WorkspaceFooter'
import { useWorkspaceView } from './workspaceRoutes'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import type { Session } from '@supabase/supabase-js'

type OpenContractStatus = 'active' | 'paused' | 'overdue'
type ContractStatus = OpenContractStatus | 'closed'
type ContractDuration = 'indefinite' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | '11' | '12'
type AuthMode = 'sign-in' | 'sign-up'

type Contract = {
  id: string
  operationId?: string
  clientId?: string
  clientName: string
  documentNumber: string
  email: string
  phone: string
  address?: string
  value: string
  date: string
  status: ContractStatus
  duration: ContractDuration
  interestPercent: number
  receipts: ContractReceipt[]
  statusEvents?: { id: number; date: string; status: ContractStatus }[]
  lastContactedOn?: string | null
  followUpOn?: string | null
  pauseReason?: string
  closedWithoutPaymentOn?: string
}

type Tenant = {
  id: string
  ownerId: string
  name: string
  subscriptionStatus: 'pending_payment' | 'trialing' | 'active' | 'past_due' | 'canceled'
}

type AuthForm = {
  email: string
  password: string
  organizationName: string
}

type ContractForm = Pick<Contract, 'clientName' | 'documentNumber' | 'email' | 'phone' | 'value' | 'date' | 'status' | 'duration' | 'interestPercent'> & { address: string; pauseReason: string }

type FormErrors = Partial<Record<keyof ContractForm, string>>

type OperationRow = {
  id: string
  code: string
  principal_amount: number
  interest_percentage: number | null
  status: ContractStatus
  duration_months: number | null
  duration_indefinite: boolean | null
  due_date: string | null
  client_id: string
  updated_at?: string
  last_contacted_on?: string | null
  follow_up_on?: string | null
  pause_reason?: string | null
  closed_without_payment_on?: string | null
  contract_receipts?: ReceiptRow[] | null
  operation_status_events?: { id: number; effective_date: string; status: ContractStatus }[] | null
  clients:
    | {
        full_name: string
        document_number: string | null
        email: string | null
        phone: string | null
        address?: string | null
      }
    | {
        full_name: string
        document_number: string | null
        email: string | null
        phone: string | null
        address?: string | null
      }[]
    | null
}

type MembershipRow = {
  tenant_id: string
  tenants:
    | {
        id: string
        name: string
        owner_id: string
        subscriptions:
          | {
              status: Tenant['subscriptionStatus']
            }[]
          | null
      }
    | {
        id: string
        name: string
        owner_id: string
        subscriptions:
          | {
              status: Tenant['subscriptionStatus']
            }[]
          | null
      }[]
    | null
}

type PendingAccessRow = {
  id: string
  status: Tenant['subscriptionStatus']
  billing_email: string | null
  created_at: string
  tenants:
    | {
        id: string
        name: string
      }
    | {
        id: string
        name: string
      }[]
    | null
}

type RegistrationResult = {
  ok: boolean
  code?: string
  message?: string
  user_id?: string
  tenant_id?: string
}

const emptyForm: ContractForm = {
  clientName: '',
  documentNumber: '',
  email: '',
  phone: '',
  address: '',
  value: '',
  date: '',
  status: 'active',
  duration: 'indefinite',
  interestPercent: 30,
  pauseReason: '',
}

const emptyAuthForm: AuthForm = {
  email: '',
  password: '',
  organizationName: '',
}

const storageKey = 'mts-appjus-contracts-v2'
const contractsPerPage = 6
const contractRpcPageSize = 5
const contractStatusLabels: Record<ContractStatus, string> = {
  active: 'Ativo',
  paused: 'Pausado',
  overdue: 'Inadimplente',
  closed: 'Encerrado',
}

const contractDurationOptions: { label: string; value: ContractDuration }[] = [
  { label: 'Sem prazo', value: 'indefinite' },
  ...Array.from({ length: 12 }, (_, index) => {
    const value = String(index + 1) as ContractDuration
    return { label: `${value}x`, value }
  }),
]

const interestPercentageOptions = [0, ...Array.from({ length: 10 }, (_, index) => (index + 1) * 10)]

const pixAmount = 'R$ 29,99'
const pixPhone = '21964976686'
const pixDisplayPhone = `+55${pixPhone}`
const pixQrPath = `${import.meta.env.BASE_URL}payments/pix-mtsappjus.svg`
const pixCopyPath = `${import.meta.env.BASE_URL}payments/pix-copia-e-cola.txt`
const trainingPath = `${import.meta.env.BASE_URL}docs/treinamento-usuario-whatsapp.txt`
const contactEmail = 'mts.ic@hotmail.com'
const contactPhone = '21964976686'
const instagramHandle = '@mtsinforj'
const whatsappLink = `https://wa.me/55${contactPhone}`

const subscriptionStatusLabels: Record<Tenant['subscriptionStatus'], string> = {
  pending_payment: 'Aguardando pagamento/liberacao',
  trialing: 'Aguardando liberacao',
  active: 'Liberado',
  past_due: 'Pendente',
  canceled: 'Cancelado',
}

function formatDuration(value: ContractDuration) {
  return value === 'indefinite' ? 'Tempo indeterminado' : `${value}x`
}

function loadContracts() {
  const stored = window.localStorage.getItem(storageKey)
  if (!stored) {
    return []
  }

  try {
    const parsedContracts = JSON.parse(stored) as Partial<Contract>[]
    return parsedContracts.map((contract, index) => ({
      id: contract.id ?? `MTS-${String(index + 1).padStart(4, '0')}`,
      operationId: contract.operationId,
      clientId: contract.clientId,
      clientName: contract.clientName ?? '',
      documentNumber: contract.documentNumber ?? '',
      email: contract.email ?? '',
      phone: contract.phone ?? '',
      address: contract.address,
      value: contract.value ?? '',
      date: contract.date ?? '',
      status: contract.status ?? 'active',
      duration: contract.duration ?? 'indefinite',
      interestPercent: Number(contract.interestPercent ?? 30),
      receipts: Array.isArray(contract.receipts) ? contract.receipts : [],
      lastContactedOn: contract.lastContactedOn,
      followUpOn: contract.followUpOn,
      pauseReason: contract.pauseReason,
      closedWithoutPaymentOn: contract.closedWithoutPaymentOn,
    }))
  } catch {
    return []
  }
}

function formatCurrency(value: string) {
  const digits = value.replace(/\D/g, '')
  if (!digits) {
    return ''
  }

  const amount = Number(digits) / 100
  return amount.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  })
}

function parseCurrencyValue(value: string) {
  const digits = value.replace(/\D/g, '')
  return digits ? Number(digits) / 100 : 0
}

function formatCurrencyAmount(value: number) {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  })
}

type ContractPage = {
  page: number
  total: number
  counts: Partial<Record<ContractStatus | 'all', number>>
  closed_paid_cents: number
  rows: OperationRow[]
}

function mapOperation(operation: OperationRow): Contract {
  const client = Array.isArray(operation.clients) ? operation.clients[0] : operation.clients
  return {
    id: operation.code,
    operationId: operation.id,
    clientId: operation.client_id,
    clientName: client?.full_name ?? '',
    documentNumber: client?.document_number ?? '',
    email: client?.email ?? '',
    phone: client?.phone ?? '',
    address: client?.address ?? undefined,
    value: formatCurrencyAmount(Number(operation.principal_amount)),
    date: operation.due_date ?? '',
    status: operation.status,
    interestPercent: Number(operation.interest_percentage ?? 30),
    receipts: (operation.contract_receipts ?? []).map(normalizeReceipt),
    lastContactedOn: operation.last_contacted_on,
    followUpOn: operation.follow_up_on,
    pauseReason: operation.pause_reason ?? undefined,
    closedWithoutPaymentOn: operation.closed_without_payment_on ?? undefined,
    statusEvents: operation.operation_status_events?.map(({ id, effective_date, status }) => ({ id, date: effective_date, status })),
    duration: operation.duration_indefinite ? 'indefinite' : String(operation.duration_months ?? 1) as ContractDuration,
  }
}

function getReceiptTerms(contract: Pick<Contract, 'value' | 'interestPercent' | 'date' | 'receipts' | 'closedWithoutPaymentOn'>) {
  return {
    startDate: contract.date,
    principalCents: Math.round(parseCurrencyValue(contract.value) * 100),
    ratePercent: contract.interestPercent,
    receipts: contract.receipts,
    closedWithoutPaymentOn: contract.closedWithoutPaymentOn,
  }
}

function clientFields(contract: Contract) {
  return {
    full_name: contract.clientName,
    document_number: contract.documentNumber,
    document_digits: onlyDigits(contract.documentNumber),
    email_domain: getEmailDomain(contract.email),
    email: contract.email,
    phone_digits: onlyDigits(contract.phone),
    phone: contract.phone,
    address: contract.address,
  }
}

function agreementFields(contract: Contract) {
  return {
    principal_amount: parseCurrencyValue(contract.value),
    status: contract.status,
    interest_percentage: contract.interestPercent,
    duration_indefinite: contract.duration === 'indefinite',
    duration_months: contract.duration === 'indefinite' ? null : Number(contract.duration),
    due_date: contract.date,
    pause_reason: contract.status === 'paused' ? contract.pauseReason?.trim() : null,
  }
}

function getInterestAmount(contract: Contract) {
  return contractFinancials(getReceiptTerms(contract)).interest30 / 100
}

function getCurrentMonthKey() {
  const today = new Date()
  today.setMinutes(today.getMinutes() - today.getTimezoneOffset())
  return today.toISOString().slice(0, 7)
}

function onlyDigits(value: string) {
  return value.replace(/\D/g, '')
}

function isValidCpf(documentNumber: string) {
  const digits = onlyDigits(documentNumber)
  if (digits.length !== 11 || /^(\d)\1+$/.test(digits)) {
    return false
  }

  const validateDigit = (size: number) => {
    const numbers = digits.slice(0, size).split('').map(Number)
    const sum = numbers.reduce((total, number, index) => total + number * (size + 1 - index), 0)
    const result = (sum * 10) % 11
    return (result === 10 ? 0 : result) === Number(digits[size])
  }

  return validateDigit(9) && validateDigit(10)
}

function isValidCnpj(documentNumber: string) {
  const digits = onlyDigits(documentNumber)
  if (digits.length !== 14 || /^(\d)\1+$/.test(digits)) {
    return false
  }

  const calculate = (base: string, weights: number[]) => {
    const sum = base.split('').reduce((total, number, index) => total + Number(number) * weights[index], 0)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }

  const firstDigit = calculate(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  const secondDigit = calculate(digits.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])

  return firstDigit === Number(digits[12]) && secondDigit === Number(digits[13])
}

function formatDocument(value: string) {
  const digits = onlyDigits(value).slice(0, 14)
  if (digits.length <= 11) {
    return digits
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2')
  }

  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2')
}

function formatPhone(value: string) {
  const digits = onlyDigits(value).slice(0, 11)
  if (digits.length <= 10) {
    return digits
      .replace(/^(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{4})(\d{1,4})$/, '$1-$2')
  }

  return digits
    .replace(/^(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d{1,4})$/, '$1-$2')
}

function isValidDocument(documentNumber: string) {
  const digits = onlyDigits(documentNumber)
  return digits.length === 11 ? isValidCpf(digits) : digits.length === 14 ? isValidCnpj(digits) : false
}

function getEmailDomain(email: string) {
  const parts = email.trim().toLowerCase().split('@')
  return parts.length === 2 ? parts[1] : ''
}

function isValidEmailDomain(email: string) {
  const domain = getEmailDomain(email)
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z]{2,})+$/i.test(domain)
}

function isValidPersonName(value: string) {
  const normalized = value.trim().replace(/\s+/g, ' ')
  const words = normalized.split(' ').filter(Boolean)
  if (words.length < 2) {
    return false
  }

  return words.every((word) => /^[\p{L}'-]{2,}$/u.test(word)) && !/(.)\1{3,}/i.test(normalized)
}

function isValidBrazilPhone(value: string) {
  const digits = onlyDigits(value)
  if ((digits.length !== 10 && digits.length !== 11) || /^(\d)\1+$/.test(digits)) {
    return false
  }

  const ddd = Number(digits.slice(0, 2))
  if (ddd < 11 || ddd > 99) {
    return false
  }

  return digits.length === 10 || digits[2] === '9'
}

function displayInfo(value: string) {
  return value.trim() || 'Sem informação'
}

function getWhatsAppPhone(value: string) {
  const digits = onlyDigits(value)
  if (!isValidBrazilPhone(digits)) {
    return ''
  }

  return `55${digits}`
}

function getDebtReminderUrl(contract: Contract) {
  const phone = getWhatsAppPhone(contract.phone)
  if (!phone) {
    return ''
  }

  const message = [
    `Ola, ${contract.clientName}.`,
    `Lembrete sobre o contrato ${contract.id}.`,
    `Valor registrado: ${contract.value}.`,
    `Data/vencimento: ${formatDate(contract.date)}.`,
    `Status: ${contractStatusLabels[contract.status]}.`,
    'Por favor, verifique a pendencia e retorne assim que possivel.',
  ].join('\n')

  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
}

function formatDate(value: string) {
  if (!value) {
    return '-'
  }

  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(new Date(value))
}

function getAccountDisplayName(session: Session | null, baseName: string | undefined) {
  if (!session) return undefined
  const profile = session.user.user_metadata ?? {}
  const firstAndLastName = [profile.first_name, profile.last_name]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim())
    .join(' ')
  const displayName = [profile.full_name, firstAndLastName, profile.name, baseName]
    .find((name): name is string => typeof name === 'string' && name.trim().length > 0 && !name.includes('@'))
  return displayName?.trim() || 'Minha conta'
}

function App() {
  const [contracts, setContracts] = useState<Contract[]>(() => isSupabaseConfigured ? [] : loadContracts())
  const [analyticsContracts, setAnalyticsContracts] = useState<Contract[]>([])
  const [analyticsReady, setAnalyticsReady] = useState(false)
  const portfolioContracts = isSupabaseConfigured ? analyticsContracts : contracts
  const [form, setForm] = useState<ContractForm>(emptyForm)
  const [editingContract, setEditingContract] = useState<Contract | null>(null)
  const [editingVersion, setEditingVersion] = useState<string | null>(null)
  const [editMessage, setEditMessage] = useState('')
  const editRequest = useRef<AbortController | null>(null)
  const newAgreementDraft = useRef<{ form: ContractForm; errors: FormErrors } | null>(null)
  const [initialSettlement, setInitialSettlement] = useState<{ date: string; interest: string } | null>(null)
  const [initialClosure, setInitialClosure] = useState<string | null>(null)
  const [today, setToday] = useState(() => paymentCalendar().dateKey)
  const agreementFinancials = contractFinancials(getReceiptTerms({ ...form, receipts: editingContract?.receipts ?? [] }))
  const [includeReceivedInterest, setIncludeReceivedInterest] = useState(true)
  const [receivedInterestCutoff, setReceivedInterestCutoff] = useState('')
  const clientDialog = useRef<HTMLDialogElement>(null)
  const clientDetailsRequest = useRef<AbortController | null>(null)
  const [clientDetails, setClientDetails] = useState<Contract | null>(null)
  const [addressMessage, setAddressMessage] = useState('')
  const [formErrors, setFormErrors] = useState<FormErrors>({})
  const [authMode, setAuthMode] = useState<AuthMode>('sign-in')
  const [authForm, setAuthForm] = useState<AuthForm>(emptyAuthForm)
  const [session, setSession] = useState<Session | null>(null)
  const [tenant, setTenant] = useState<Tenant | null>(null)
  const [clearingBase, setClearingBase] = useState(false)
  const [deletingContractId, setDeletingContractId] = useState<string | null>(null)
  const [contractsRevision, setContractsRevision] = useState(0)
  const ownsSelectedBase = !isSupabaseConfigured || Boolean(tenant && tenant.ownerId === session?.user.id)
  const closeDate = initialSettlement?.date || initialClosure
  const lastHistoryDay = closeDate && closeDate < today ? closeDate : today
  const historyThrough = receivedInterestCutoff && receivedInterestCutoff < lastHistoryDay ? receivedInterestCutoff : lastHistoryDay
  const showInterestHistory = !editingContract && form.date < today && Boolean(form.date) && agreementFinancials.interest30 > 0
  const generatedDates = showInterestHistory ? monthlyPaymentDates(form.date, lastHistoryDay, form.duration) : []
  const historyDates = ownsSelectedBase && includeReceivedInterest
    ? generatedDates.filter((due) => due <= historyThrough)
    : []
  const historyTotal = historyDates.length * agreementFinancials.interest30
  const recordHistory = historyDates.length > 0
  const settledInterest = initialSettlement ? parseReceiptValue(initialSettlement.interest) : 0
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured)
  const [query, setQuery] = useState('')
  const [serverQuery, setServerQuery] = useState('')
  const [contractTab, setContractTab] = useState<ContractStatus | 'all'>('active')
  const [requestedPage, setCurrentPage] = useState(1)
  const [serverPage, setServerPage] = useState<ContractPage | null>(null)
  const [loadingContractPage, setLoadingContractPage] = useState(false)
  const [receiptsContractId, setReceiptsContractId] = useState<string | null>(null)
  const receiptsContract = contracts.find(({ id }) => id === receiptsContractId)
  const allowExistingHistory = Boolean(ownsSelectedBase && receiptsContract && receiptsContract.status !== 'closed' && !receiptsContract.receipts.length && receiptsContract.interestPercent > 0)
  const [pendingAccess, setPendingAccess] = useState<PendingAccessRow[]>([])
  const [systemMessage, setSystemMessage] = useState('')
  const brandLogoPath = `${import.meta.env.BASE_URL}brand/mts-appjus-logo.png`
  const isAppAdmin = session?.user.email?.toLowerCase() === contactEmail
  const workspaceView = useWorkspaceView(isAppAdmin)
  const workspaceHeading = useRef<HTMLHeadingElement>(null)
  const intakeHeading = useRef<HTMLHeadingElement>(null)
  const agreementAttempt = useRef<{ key: string; id: string } | null>(null)
  const submittingAgreement = useRef(false)
  const [savingAgreement, setSavingAgreement] = useState(false)
  const loadingEdit = Boolean(editingContract && isSupabaseConfigured && !editingVersion)

  useEffect(() => {
    const refreshDate = () => setToday(paymentCalendar().dateKey)
    const timer = window.setInterval(refreshDate, 30_000)
    window.addEventListener('focus', refreshDate)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshDate)
    }
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
    workspaceHeading.current?.focus({ preventScroll: true })
  }, [workspaceView.id])

  const loadPendingAccess = useCallback(async () => {
    if (!supabase || !isAppAdmin) {
      setPendingAccess([])
      return
    }

    const { data, error } = await supabase
      .from('subscriptions')
      .select('id, status, billing_email, created_at, tenants(id, name)')
      .neq('status', 'active')
      .order('created_at', { ascending: false })

    if (error) {
      setSystemMessage('Nao foi possivel carregar acessos pendentes.')
      return
    }

    setPendingAccess((data ?? []) as PendingAccessRow[])
  }, [isAppAdmin])

  async function approveAccess(subscriptionId: string) {
    if (!supabase || !isAppAdmin) {
      return
    }

    const { error } = await supabase
      .from('subscriptions')
      .update({
        status: 'active',
        provider: 'pix',
        approved_at: new Date().toISOString(),
        approved_by: session?.user.id ?? null,
        current_period_end: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', subscriptionId)

    if (error) {
      setSystemMessage('Nao foi possivel liberar este acesso.')
      return
    }

    setSystemMessage('Acesso liberado. O usuario ja pode entrar no sistema.')
    await loadPendingAccess()
  }

  async function copyPixPayload() {
    try {
      const response = await fetch(pixCopyPath)
      const payload = await response.text()
      await navigator.clipboard.writeText(payload.trim())
      setSystemMessage('Codigo Pix copiado. Envie o comprovante pelo WhatsApp para liberar o acesso.')
    } catch {
      await navigator.clipboard.writeText(pixPhone)
      setSystemMessage('Chave Pix telefone copiada. Envie o comprovante pelo WhatsApp para liberar o acesso.')
    }
  }

  async function loadTenant(currentSession: Session | null) {
    if (!isSupabaseConfigured || !supabase || !currentSession) {
      setTenant(null)
      return null
    }

    const currentUserIsAdmin = currentSession.user.email?.toLowerCase() === contactEmail

    const { data, error } = await supabase
      .from('tenant_members')
      .select('tenant_id, tenants(id, name, owner_id, subscriptions(status))')
      .eq('user_id', currentSession.user.id)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (error) {
      setSystemMessage('Nao foi possivel carregar a empresa do usuario.')
      return null
    }

    const membership = data as MembershipRow | null
    const tenantData = Array.isArray(membership?.tenants) ? membership?.tenants[0] : membership?.tenants
    if (!tenantData) {
      setTenant(null)
      setSystemMessage(
        currentUserIsAdmin
          ? 'Use Liberar acessos para autorizar clientes.'
          : 'Usuario autenticado sem empresa vinculada. Crie uma conta nova ou solicite convite.',
      )
      return null
    }

    const subscription = tenantData.subscriptions?.[0]
    const nextTenant: Tenant = {
      id: tenantData.id,
      name: tenantData.name,
      ownerId: tenantData.owner_id,
      subscriptionStatus: subscription?.status ?? 'trialing',
    }

    setTenant(nextTenant)
    return nextTenant
  }

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthLoading(false)
      return
    }

    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await loadTenant(data.session)
      setAuthLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (!nextSession) {
        setTenant(null)
        setContracts([])
        setAnalyticsContracts([])
        setAnalyticsReady(false)
      } else {
        void loadTenant(nextSession)
      }
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  const usesServerPagination = isSupabaseConfigured && workspaceView.id === 'contratos'

  useEffect(() => {
    if (!isSupabaseConfigured) return
    const timer = window.setTimeout(() => setServerQuery(query.trim()), 180)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const request = new AbortController()
    async function loadSupabaseContracts() {
      if (!isSupabaseConfigured || !supabase || !session || !tenant) return

      if (usesServerPagination) {
        const client = supabase
        setLoadingContractPage(true)
        const loadPage = async (page: number) => {
          const { data, error } = await client.rpc('list_contract_page', {
            p_tenant_id: tenant.id,
            p_page: page,
            p_tab: contractTab,
            p_date_mode: 'all',
            p_date: '',
            p_search: serverQuery,
          }).abortSignal(request.signal)
          const result = data as ContractPage | null
          return !error && result && Array.isArray(result.rows) ? result : null
        }
        const rpcPageAt = (offset: number) => Math.floor(offset / contractRpcPageSize) + 1
        const initialPage = await loadPage(rpcPageAt((requestedPage - 1) * contractsPerPage))
        if (request.signal.aborted) return

        const total = initialPage?.total ?? 0
        const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / contractsPerPage)))
        const offset = (page - 1) * contractsPerPage
        const count = Math.min(contractsPerPage, total - offset)
        const first = rpcPageAt(offset)
        const last = count ? rpcPageAt(offset + count - 1) : first
        const requiredPages = initialPage ? await Promise.all(
          Array.from({ length: last - first + 1 }, (_, index) => {
            const rpcPage = first + index
            return rpcPage === initialPage.page ? initialPage : loadPage(rpcPage)
          }),
        ) : []
        if (request.signal.aborted) return

        setLoadingContractPage(false)
        const start = offset % contractRpcPageSize
        const rows = requiredPages.flatMap((result) => result?.rows ?? []).slice(start, start + count)
        if (!initialPage || rows.length !== count || requiredPages.some((result, index) => result?.page !== first + index)) {
          setSystemMessage('Não foi possível carregar a página de contratos.')
          setServerPage(null)
          setContracts([])
          return
        }
        setServerPage({ ...initialPage, page, rows })
        setContracts(rows.map(mapOperation))
        return
      }

      if (workspaceView.id !== 'dashboard' && workspaceView.id !== 'relatorio') return
      setAnalyticsReady(false)
      const operationRows: OperationRow[] = []
      const pageSize = 500
      for (let offset = 0; !request.signal.aborted; offset += pageSize) {
        const { data, error } = await supabase
          .from('operations')
          .select('id, code, principal_amount, interest_percentage, status, duration_months, duration_indefinite, due_date, client_id, last_contacted_on, follow_up_on, pause_reason, closed_without_payment_on, clients(full_name, document_number, email, phone), contract_receipts(id, payment_month, payment_date, created_at, kind, interest_amount, principal_amount), operation_status_events(id, effective_date, status)')
          .eq('tenant_id', tenant.id)
          .order('created_at', { ascending: false })
          .order('id')
          .range(offset, offset + pageSize - 1)
          .abortSignal(request.signal)

        if (request.signal.aborted) return
        if (error) {
          setSystemMessage('Não foi possível carregar os contratos.')
          return
        }

        const page = (data ?? []) as OperationRow[]
        operationRows.push(...page)
        if (page.length < pageSize) break
      }
      setAnalyticsContracts(operationRows.map(mapOperation))
      setAnalyticsReady(true)
    }

    void loadSupabaseContracts()
    return () => request.abort()
  }, [session, tenant, contractsRevision, workspaceView.id, usesServerPagination, requestedPage, contractTab, serverQuery])

  useEffect(() => {
    if (workspaceView.id === 'liberacao') void loadPendingAccess()
  }, [loadPendingAccess, workspaceView.id])

  const filteredContracts = useMemo(() => {
    if (usesServerPagination) return contracts
    const normalizedQuery = query.trim().toLowerCase()
    const contractsByStatus = contractTab === 'all' ? contracts : contracts.filter((contract) => contract.status === contractTab)

    if (!normalizedQuery) {
      return contractsByStatus
    }

    return contractsByStatus.filter((contract) =>
      [
        contract.id,
        contract.clientName,
        contract.documentNumber,
        contract.email,
        contract.phone,
        contract.value,
        contract.date,
        `${contract.interestPercent}%`,
        formatCurrencyAmount(getInterestAmount(contract)),
        contractStatusLabels[contract.status],
        formatDuration(contract.duration),
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery),
    )
  }, [contractTab, contracts, query, usesServerPagination])

  const matchingCount = usesServerPagination ? serverPage?.total ?? 0 : filteredContracts.length
  const baseCount = usesServerPagination ? serverPage?.counts.all ?? 0 : contracts.length
  const totalPages = Math.max(1, Math.ceil(matchingCount / contractsPerPage))
  const currentPage = usesServerPagination ? serverPage?.page ?? 1 : Math.min(requestedPage, totalPages)

  useEffect(() => {
    if (!usesServerPagination) setCurrentPage((page) => Math.min(page, totalPages))
  }, [totalPages, usesServerPagination])

  const pagedContracts = usesServerPagination ? filteredContracts : filteredContracts.slice((currentPage - 1) * contractsPerPage, currentPage * contractsPerPage)
  const pageSearch = usesServerPagination ? serverQuery : query
  useEffect(() => {
    setCurrentPage(1)
  }, [contractTab, pageSearch])

  function persistContracts(nextContracts: Contract[], message = 'Alteracoes salvas no sistema.') {
    setContracts(nextContracts)
    if (!isSupabaseConfigured) {
      window.localStorage.setItem(storageKey, JSON.stringify(nextContracts))
    }
    if (usesServerPagination) setContractsRevision((current) => current + 1)
    setSystemMessage(message)
  }

  async function saveContactDates(id: string, dates: ContactDates) {
    const contract = portfolioContracts.find((item) => item.id === id && item.status !== 'closed')
    if (!contract) return 'Contrato indisponível para registrar contato.'
    if (dates.lastContactedOn && dates.lastContactedOn > today) return 'O último contato precisa ser hoje ou antes.'
    const update = (items: Contract[]) => items.map((item) => item.id === id ? { ...item, ...dates } : item)
    if (!isSupabaseConfigured) {
      persistContracts(update(contracts), '')
      return
    }

    if (!supabase || !tenant || !contract.operationId) return 'A carteira ainda não está disponível.'
    let request = supabase.from('operations')
      .update({ last_contacted_on: dates.lastContactedOn, follow_up_on: dates.followUpOn })
      .eq('id', contract.operationId)
      .eq('tenant_id', tenant.id)
      .neq('status', 'closed')
    request = contract.lastContactedOn ? request.eq('last_contacted_on', contract.lastContactedOn) : request.is('last_contacted_on', null)
    request = contract.followUpOn ? request.eq('follow_up_on', contract.followUpOn) : request.is('follow_up_on', null)
    const { data, error } = await request.select('id').maybeSingle()
    if (error) return 'Não foi possível salvar as datas de contato.'
    if (!data) {
      setContractsRevision((current) => current + 1)
      return 'O contrato mudou. Selecione-o novamente para editar.'
    }
    setAnalyticsContracts(update)
    setContracts(update)
  }

  function updateAuthForm(field: keyof AuthForm, value: string) {
    setAuthForm((current) => ({ ...current, [field]: value }))
  }

  async function createTenantForUser(currentSession: Session, organizationName: string) {
    if (!supabase) {
      return null
    }

    const tenantName = organizationName.trim() || `Base de ${currentSession.user.email ?? 'usuario'}`
    const { data: tenantData, error: tenantError } = await supabase
      .from('tenants')
      .insert({ name: tenantName, owner_id: currentSession.user.id })
      .select('id, name')
      .single()

    if (tenantError) {
      setSystemMessage('Login feito, mas nao foi possivel criar a empresa.')
      return null
    }

    await supabase.from('tenant_members').insert({
      tenant_id: tenantData.id,
      user_id: currentSession.user.id,
      role: 'owner',
    })

    await supabase.from('subscriptions').insert({
      tenant_id: tenantData.id,
      status: 'pending_payment',
      billing_email: currentSession.user.email,
      provider: 'pix',
      provider_subscription_id: 'PIX_UNICO_29_99',
      payment_amount: 29.99,
      payment_method: 'pix',
    })

    const nextTenant: Tenant = {
      id: tenantData.id,
      name: tenantData.name,
      ownerId: currentSession.user.id,
      subscriptionStatus: 'pending_payment',
    }
    setTenant(nextTenant)
    return nextTenant
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) {
      setSystemMessage('O login está indisponível no momento.')
      return
    }

    setSystemMessage('')
    setAuthLoading(true)
    if (authMode === 'sign-up') {
      const normalizedEmail = authForm.email.trim().toLowerCase()
      const { data: registration, error: registrationError } = await supabase.rpc('register_app_user', {
        p_email: normalizedEmail,
        p_password: authForm.password,
        p_organization_name: authForm.organizationName,
      })

      if (registrationError) {
        setSystemMessage('Nao foi possivel criar o acesso agora. Tente novamente ou chame no WhatsApp.')
        setAuthLoading(false)
        return
      }

      const registrationResult = registration as RegistrationResult | null
      if (!registrationResult?.ok) {
        setSystemMessage(registrationResult?.message ?? 'Nao foi possivel criar este acesso.')
        setAuthLoading(false)
        return
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: authForm.password,
      })

      if (error) {
        setSystemMessage('Conta criada. Entre com seu e-mail e senha para acompanhar a liberacao.')
        setAuthLoading(false)
        return
      }

      setSession(data.session)
      await loadTenant(data.session)
      setSystemMessage('Conta criada sem limite de e-mail. Pague o Pix e envie o comprovante para liberar o login.')
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: authForm.email.trim(),
        password: authForm.password,
      })

      if (error) {
        setSystemMessage(error.message)
        setAuthLoading(false)
        return
      }

      setSession(data.session)
      const loadedTenant = await loadTenant(data.session)
      const signingInAsAdmin = data.session?.user.email?.toLowerCase() === contactEmail
      if (!loadedTenant && data.session && !signingInAsAdmin) {
        await createTenantForUser(data.session, authForm.organizationName)
      }
    }

    setAuthLoading(false)
  }

  async function handleSignOut() {
    closeContractEdit()
    if (supabase) {
      await supabase.auth.signOut()
    }
    setSession(null)
    setTenant(null)
    setContracts([])
    setSystemMessage('Sessao encerrada.')
  }

  function updateForm(field: keyof ContractForm, value: string) {
    setForm((current) => ({
      ...current,
      [field]:
        field === 'value'
          ? formatCurrency(value)
          : field === 'documentNumber'
            ? formatDocument(value)
            : field === 'phone'
              ? formatPhone(value)
              : field === 'interestPercent'
                ? Number(value)
              : value,
    }))
    setFormErrors((current) => ({ ...current, [field]: undefined }))
  }

  function validateField(field: keyof ContractForm, value: string) {
    const trimmed = value.trim()

    if (field === 'clientName' && trimmed !== editingContract?.clientName.trim() && !isValidPersonName(trimmed)) {
      return 'Nao validado: informe nome completo ou razao social valida.'
    }

    if (field === 'documentNumber' && trimmed && !isValidDocument(trimmed)) {
      return 'Nao validado: CPF/CNPJ com digito verificador invalido.'
    }

    if (field === 'phone' && trimmed && !isValidBrazilPhone(trimmed)) {
      return 'Nao validado: telefone brasileiro com DDD e numero real.'
    }

    if (field === 'email' && trimmed && !isValidEmailDomain(trimmed)) {
      return 'Nao validado: dominio de e-mail invalido.'
    }

    if (field === 'value' && Number(trimmed.replace(/\D/g, '')) <= 0) {
      return 'Nao validado: informe valor maior que zero.'
    }

    if (field === 'date' && Number.isNaN(new Date(`${trimmed}T00:00:00`).getTime())) {
      return 'Nao validado: informe uma data real.'
    }

    return ''
  }

  function validateAndMarkField(field: keyof ContractForm) {
    const error = validateField(field, String(form[field] ?? ''))
    setFormErrors((current) => ({ ...current, [field]: error || undefined }))
    return !error
  }

  function validateForm(nextContract: Contract) {
    const requiredFields: (keyof ContractForm)[] = [
      'clientName',
      'value',
      'date',
    ]
    const nextErrors: FormErrors = {}

    for (const field of requiredFields) {
      const error = validateField(field, String(nextContract[field] ?? ''))
      if (error) {
        nextErrors[field] = error
      }
    }

    if (nextContract.email) {
      const emailError = validateField('email', nextContract.email)
      if (emailError) {
        nextErrors.email = emailError
      }
    }

    if (editingContract) {
      for (const field of ['documentNumber', 'phone'] as const) {
        if (nextContract[field] === editingContract[field]) continue
        const error = validateField(field, nextContract[field])
        if (error) nextErrors[field] = error
      }
    }

    setFormErrors(nextErrors)
    return nextErrors
  }

  async function lookupDocument(documentNumber: string) {
    const documentDigits = onlyDigits(documentNumber)
    if (!documentDigits) {
      setFormErrors((current) => ({ ...current, documentNumber: undefined }))
      return
    }

    if (documentDigits.length !== 11 && documentDigits.length !== 14) {
      return
    }

    if (!isValidDocument(documentDigits)) {
      setFormErrors((current) => ({
        ...current,
        documentNumber: 'Nao validado: CPF/CNPJ com digito verificador invalido.',
      }))
      setSystemMessage('CPF/CNPJ com digito verificador invalido.')
      return
    }

    const localMatch = !isSupabaseConfigured && contracts.find((contract) => onlyDigits(contract.documentNumber) === documentDigits)
    if (localMatch) {
      setForm((current) => ({
        ...current,
        clientName: localMatch.clientName,
        email: localMatch.email,
        phone: localMatch.phone,
        address: current.address || localMatch.address || '',
      }))
      setFormErrors((current) => ({ ...current, documentNumber: undefined }))
      return
    }

    if (!supabase || !tenant) {
      setFormErrors((current) => ({ ...current, documentNumber: undefined }))
      return
    }

    const { data, error } = await supabase
      .from('clients')
      .select('full_name, document_number, email, phone, address')
      .eq('tenant_id', tenant.id)
      .eq('document_digits', documentDigits)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error) {
      setSystemMessage('CPF/CNPJ validado. Não foi possível consultar o cadastro.')
      return
    }

    if (!data) {
      setFormErrors((current) => ({ ...current, documentNumber: undefined }))
      return
    }

    setForm((current) => onlyDigits(current.documentNumber) !== documentDigits ? current : ({
      ...current,
      clientName: data.full_name ?? current.clientName,
      documentNumber: formatDocument(data.document_number ?? current.documentNumber),
      email: data.email ?? current.email,
      phone: data.phone ?? current.phone,
      address: current.address || data.address || '',
    }))
    setFormErrors((current) => ({ ...current, documentNumber: undefined }))
  }

  async function lookupPhone(phone: string) {
    const phoneDigits = onlyDigits(phone)
    if (!phoneDigits) {
      setFormErrors((current) => ({ ...current, phone: undefined }))
      return
    }

    if (!isValidBrazilPhone(phoneDigits)) {
      setFormErrors((current) => ({
        ...current,
        phone: 'Nao validado: telefone brasileiro com DDD e numero real.',
      }))
      return
    }

    const localMatch = !isSupabaseConfigured && contracts.find((contract) => onlyDigits(contract.phone) === phoneDigits)
    if (localMatch) {
      setForm((current) => ({
        ...current,
        clientName: localMatch.clientName,
        documentNumber: localMatch.documentNumber,
        email: localMatch.email,
        address: current.address || localMatch.address || '',
      }))
      setFormErrors((current) => ({ ...current, phone: undefined }))
      return
    }

    if (!supabase || !tenant) {
      setFormErrors((current) => ({ ...current, phone: undefined }))
      return
    }

    const { data, error } = await supabase
      .from('clients')
      .select('full_name, document_number, email, phone, address')
      .eq('tenant_id', tenant.id)
      .eq('phone_digits', phoneDigits)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error) {
      setSystemMessage('Telefone validado. Não foi possível consultar o cadastro.')
      return
    }

    if (!data) {
      setFormErrors((current) => ({ ...current, phone: undefined }))
      return
    }

    setForm((current) => onlyDigits(current.phone) !== phoneDigits ? current : ({
      ...current,
      clientName: data.full_name ?? current.clientName,
      documentNumber: formatDocument(data.document_number ?? current.documentNumber),
      email: data.email ?? current.email,
      phone: formatPhone(data.phone ?? current.phone),
      address: current.address || data.address || '',
    }))
    setFormErrors((current) => ({ ...current, phone: undefined }))
  }

  async function openClientDetails(contract: Contract) {
    clientDetailsRequest.current?.abort()
    setClientDetails(contract)
    setAddressMessage('')
    clientDialog.current?.showModal()

    if (!supabase || !tenant || !contract.clientId || contract.address !== undefined) return

    const request = new AbortController()
    clientDetailsRequest.current = request
    setAddressMessage('Carregando endereço…')
    const { data, error } = await supabase
      .from('clients')
      .select('address')
      .eq('tenant_id', tenant.id)
      .eq('id', contract.clientId)
      .abortSignal(request.signal)
      .maybeSingle()
    if (request.signal.aborted) return

    setClientDetails({ ...contract, address: data?.address ?? undefined })
    setAddressMessage(error ? 'Não foi possível carregar o endereço.' : '')
  }

  function closeContractEdit() {
    editRequest.current?.abort()
    setEditingContract(null)
    setEditingVersion(null)
    setEditMessage('')
    const draft = newAgreementDraft.current
    if (draft) {
      setForm(draft.form)
      setFormErrors(draft.errors)
      newAgreementDraft.current = null
    }
  }

  async function openContractEdit(contract: Contract, focusStatus = false) {
    if (submittingAgreement.current || clearingBase || deletingContractId) return
    if (!newAgreementDraft.current) newAgreementDraft.current = { form, errors: formErrors }
    editRequest.current?.abort()
    setEditingVersion(null)
    setEditMessage('')
    setFormErrors({})
    function fill(current: Contract) {
      const { clientName, documentNumber, email, phone, value, date, status, duration, interestPercent } = current
      setEditingContract(current)
      setForm({ clientName, documentNumber, email, phone, value, date, status, duration, interestPercent,
        address: current.address ?? '', pauseReason: current.pauseReason ?? '',
      })
    }
    fill(contract)
    requestAnimationFrame(() => {
      if (focusStatus && !isSupabaseConfigured) document.getElementById('contract-status')?.focus()
      else intakeHeading.current?.focus()
    })
    if (!supabase || !tenant || !contract.operationId) return

    const request = new AbortController()
    editRequest.current = request
    const { data, error } = await supabase.from('operations')
      .select('id, code, updated_at, principal_amount, interest_percentage, status, duration_months, duration_indefinite, due_date, client_id, pause_reason, closed_without_payment_on, clients(full_name, document_number, email, phone, address), contract_receipts(id, payment_month, payment_date, created_at, kind, interest_amount, principal_amount)')
      .eq('tenant_id', tenant.id)
      .eq('id', contract.operationId)
      .abortSignal(request.signal)
      .maybeSingle()
    if (request.signal.aborted) return
    if (error || !data?.updated_at) {
      setEditMessage('Não foi possível abrir o contrato. Cancele e tente novamente.')
      return
    }
    fill(mapOperation(data as OperationRow))
    setEditingVersion(data.updated_at)
    if (focusStatus) requestAnimationFrame(() => document.getElementById('contract-status')?.focus())
  }

  async function saveContractEdit(original: Contract, next: Contract) {
    const edited = { ...original, ...next, receipts: original.receipts, id: original.id }
    if (!isSupabaseConfigured) {
      const terms = getReceiptTerms(edited)
      const previous = getReceiptTerms(original)
      const principalPaid = sumReceipts(original.receipts).principalCents
      if (terms.principalCents !== previous.principalCents &&
          (original.status === 'closed' || (principalPaid > 0 && terms.principalCents <= principalPaid))) {
        setEditMessage('O novo valor conflita com abatimentos ou quitação. Corrija os pagamentos na carteira antes de alterar o valor.')
        return
      }
      if (edited.date !== original.date && original.receipts.some(({ date, month }) => date ? date < edited.date : month < edited.date.slice(0, 7))) {
        setEditMessage('A data inicial deve ser igual ou anterior ao primeiro pagamento registrado.')
        return
      }
    } else {
      if (!supabase || !tenant || !original.operationId || !editingVersion) return
      submittingAgreement.current = true
      setSavingAgreement(true)
      try {
        const { data, error } = await supabase.rpc('update_agreement', {
          p_tenant_id: tenant.id,
          p_operation_id: original.operationId,
          p_updated_at: editingVersion,
          p_client: clientFields(edited),
          p_agreement: agreementFields(edited),
        })
        if (error || !data) {
          setEditMessage(error?.code === 'P0001' ? error.message : 'Não foi possível salvar a edição. Tente novamente.')
          return
        }
      } catch {
        setEditMessage('Não foi possível confirmar a edição. Reabra o contrato para verificar.')
        return
      } finally {
        submittingAgreement.current = false
        setSavingAgreement(false)
      }
    }
    persistContracts(contracts.map((contract) => contract.id === original.id ? edited : contract), 'Contrato atualizado.')
    closeContractEdit()
    if (edited.status !== original.status) {
      setContractTab(edited.status)
      setCurrentPage(1)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingAgreement.current) return

    const nextContract: Contract = {
      ...form,
      receipts: [],
      id: '',
      clientName: form.clientName.trim(),
      documentNumber: form.documentNumber.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      value: form.value.trim(),
      date: form.date,
      interestPercent: form.interestPercent,
      pauseReason: form.status === 'paused' ? form.pauseReason.trim() : undefined,
    }

    const nextErrors = validateForm(nextContract)
    if (Object.keys(nextErrors).length > 0) {
      const message = 'Confira os campos destacados antes de salvar.'
      if (editingContract) setEditMessage(message)
      else setSystemMessage(message)
      return
    }

    if (editingContract) {
      setEditMessage('')
      await saveContractEdit(editingContract, nextContract)
      return
    }

    const terms = getReceiptTerms(nextContract)
    const paidInterest = settledInterest
    if (initialClosure !== null && (!initialClosure || initialClosure < terms.startDate || initialClosure > today)) {
      setSystemMessage('Escolha uma data de encerramento entre o início do contrato e hoje.')
      return
    }
    if (initialSettlement) {
      const enteredInterest = initialSettlement.interest.trim()
      if (enteredInterest && paidInterest === 0 && !/^0+(?:[.,]0{1,2})?$/.test(enteredInterest)) {
        setSystemMessage('Confira o valor dos juros recebidos na quitação.')
        return
      }
      const paymentError = validatePayment(terms, {
        date: initialSettlement.date, principalCents: terms.principalCents, interestCents: paidInterest, id: '',
      }, today)
      if (paymentError) {
        setSystemMessage(paymentError)
        return
      }
    }

    if (isSupabaseConfigured && supabase) {
      if (!tenant) {
        setSystemMessage('Selecione ou crie uma empresa antes de cadastrar contratos.')
        return
      }

      const client = clientFields(nextContract)
      const agreement = agreementFields(nextContract)
      const key = JSON.stringify([tenant.id, client, agreement, initialSettlement?.date, initialClosure, paidInterest, recordHistory ? historyThrough : null])
      const attempt = agreementAttempt.current?.key === key
        ? agreementAttempt.current
        : { key, id: crypto.randomUUID() }
      agreementAttempt.current = attempt
      submittingAgreement.current = true
      setSavingAgreement(true)

      try {
        const params = {
          p_tenant_id: tenant.id,
          p_operation_id: attempt.id,
          p_client: client,
          p_agreement: agreement,
        }
        const { data, error } = initialClosure
          ? await supabase.rpc('create_agreement_unpaid_closure', {
            ...params, p_closed_on: initialClosure, p_received_through: recordHistory ? historyThrough : null,
          })
          : recordHistory
          ? await supabase.rpc('create_agreement_with_received_interest', {
            ...params,
            p_received_through: historyThrough,
            p_settlement_date: initialSettlement?.date ?? null,
            p_interest_paid: paidInterest / 100,
          })
          : initialSettlement
          ? await supabase.rpc('create_settled_agreement', {
            ...params,
            p_settlement_date: initialSettlement.date,
            p_interest_paid: paidInterest / 100,
          })
          : await supabase.rpc('create_agreement', params)
        const saved = data as {
          id: string; client_id: string; code: string; status?: ContractStatus; receipts?: ReceiptRow[]; closed_without_payment_on?: string
        } | null
        if (error || !saved) {
          setSystemMessage(error?.code === 'P0001' ? error.message : 'Não foi possível salvar o acordo. Tente novamente.')
          return
        }
        nextContract.id = saved.code
        nextContract.clientId = saved.client_id
        nextContract.operationId = saved.id
        if (((initialSettlement || initialClosure) && saved.status !== 'closed')
          || (initialClosure && saved.closed_without_payment_on !== initialClosure)
          || ((initialSettlement || recordHistory) && !Array.isArray(saved.receipts))) {
          setSystemMessage('Não foi possível confirmar os pagamentos. Tente salvar novamente.')
          return
        }
        nextContract.status = saved.status ?? nextContract.status
        nextContract.closedWithoutPaymentOn = saved.closed_without_payment_on
        nextContract.receipts = (saved.receipts ?? []).map(normalizeReceipt)
        setContracts((current) => [nextContract, ...current.filter((contract) => contract.id !== saved.code)])
        setContractsRevision((current) => current + 1)
        setSystemMessage(initialClosure ? 'Contrato salvo como encerrado sem pagamento.' : initialSettlement ? 'Contrato salvo como quitado.' : 'Contrato salvo.')
        agreementAttempt.current = null
      } catch {
        setSystemMessage('Não foi possível confirmar o cadastro. Tente salvar novamente.')
        return
      } finally {
        submittingAgreement.current = false
        setSavingAgreement(false)
      }
    } else {
      const sequence = contracts.reduce((max, contract) => Math.max(max, Number(/^MTS-(\d+)$/.exec(contract.id)?.[1]) || 0), 0)
      nextContract.id = `MTS-${String(sequence + 1).padStart(4, '0')}`
      if (recordHistory) nextContract.receipts = createLocalInterestReceipts(historyDates, agreementFinancials.interest30)
      if (initialClosure) {
        nextContract.status = 'closed'
        nextContract.closedWithoutPaymentOn = initialClosure
      }
      if (initialSettlement) {
        const previousStatus = nextContract.status === 'closed' ? 'active' : nextContract.status
        nextContract.status = 'closed'
        nextContract.receipts.push({
          id: crypto.randomUUID(),
          date: initialSettlement.date,
          month: initialSettlement.date.slice(0, 7),
          createdAt: new Date().toISOString(),
          principalCents: terms.principalCents,
          interestCents: paidInterest,
          kind: 'settlement',
          previousStatus,
        })
      }
      persistContracts([nextContract, ...contracts], initialClosure ? 'Contrato salvo como encerrado sem pagamento.' : initialSettlement ? 'Contrato salvo como quitado.' : 'Contrato salvo.')
    }

    setContractTab(initialSettlement || initialClosure ? 'closed' : nextContract.status)
    setCurrentPage(1)
    setQuery('')
    setForm(emptyForm)
    setInitialSettlement(null)
    setInitialClosure(null)
    setIncludeReceivedInterest(true)
    setReceivedInterestCutoff('')
    setFormErrors({})
  }

  async function registerExistingHistory(start: string, through: string): Promise<string | undefined> {
    if (!receiptsContract || !allowExistingHistory) return 'Contrato indisponível para registrar juros retroativos.'
    const terms = getReceiptTerms(receiptsContract)
    const dates = monthlyPaymentDates(start, through, receiptsContract.duration)
    if (!dates.length || through > today) return 'Escolha um período com pelo menos um vencimento mensal.'

    let receipts: ContractReceipt[]
    if (isSupabaseConfigured) {
      if (!supabase || !receiptsContract.operationId) return 'Contrato indisponível para registrar juros retroativos.'
      const { data, error } = await supabase.rpc('register_existing_received_interest', {
        p_operation_id: receiptsContract.operationId,
        p_start_date: start,
        p_received_through: through,
      })
      if (error) return error.code === 'P0001' ? error.message : 'Não foi possível registrar os juros retroativos.'
      const result = data as { start_date: string; receipts: ReceiptRow[] } | null
      if (!result || result.start_date !== start || !Array.isArray(result.receipts)) return 'Não foi possível confirmar os recebimentos.'
      if (!result.receipts.length) return 'O período já foi registrado e seus pagamentos foram estornados. Use a carteira para lançar pagamentos.'
      receipts = result.receipts.map(normalizeReceipt)
    } else {
      receipts = createLocalInterestReceipts(dates, contractFinancials(terms).interest30)
    }

    persistContracts(
      contracts.map((contract) => contract.id === receiptsContract.id ? { ...contract, date: start, receipts } : contract),
      'Juros retroativos registrados.',
    )
    return undefined
  }

  async function recordReceipt(payment: ContractPayment, correctionId?: string): Promise<string | undefined> {
    if (!receiptsContract) return 'Selecione um contrato.'
    const original = correctionId ? receiptsContract.receipts.find(({ id }) => id === correctionId) : undefined
    if (correctionId && !original) return 'O pagamento já foi alterado. Atualize a página.'

    const reversing = Boolean(original && payment.principalCents === 0 && payment.interestCents === 0)
    const terms = getReceiptTerms(receiptsContract)
    const correction = original ? planPaymentCorrection(terms, original, payment.principalCents) : undefined
    const remainingReceipts = correction?.receipts ?? receiptsContract.receipts
    const validation = reversing ? undefined : validatePayment(terms, payment, undefined, original)
    if (validation) return validation

    const statusBeforePayment = correction?.closing && !correction.retained
      ? correction.closing.previousStatus ?? 'active'
      : receiptsContract.status
    const settlesBalance = !correction?.retained && payment.principalCents > 0
      && payment.principalCents === (correction?.balance ?? remainingPrincipal(terms))
    let status: ContractStatus = settlesBalance ? 'closed' : statusBeforePayment
    let receipts: ContractReceipt[]

    if (isSupabaseConfigured) {
      if (!supabase || !receiptsContract.operationId || !tenant) return 'Contrato indisponível para registrar pagamentos.'
      const params = {
        p_operation_id: receiptsContract.operationId,
        p_date: payment.date,
        p_principal: payment.principalCents / 100,
        p_interest: payment.interestCents / 100,
        p_request_id: payment.id,
      }
      const { data, error } = original
        ? await supabase.rpc('correct_contract_payment', { ...params, p_receipt_id: original.id })
        : await supabase.rpc('record_contract_payment', params)
      if (error) return error.code === 'P0001' ? error.message : 'Não foi possível registrar o pagamento.'
      const result = data as { status: ContractStatus; receipts: ReceiptRow[] } | null
      if (!result || !Array.isArray(result.receipts)) return 'Não foi possível confirmar o pagamento.'
      status = result.status
      receipts = result.receipts.map(normalizeReceipt)
    } else {
      receipts = reversing ? remainingReceipts : [...remainingReceipts, {
        ...payment,
        month: payment.date.slice(0, 7),
        createdAt: new Date().toISOString(),
        kind: settlesBalance ? 'settlement' : 'payment',
        previousStatus: settlesBalance && statusBeforePayment !== 'closed' ? statusBeforePayment : undefined,
      }]
    }

    const statusChanged = status !== receiptsContract.status
    const message = original
      ? reversing ? 'Pagamento estornado.' : 'Pagamento corrigido.'
      : statusChanged && status === 'closed' ? 'Quitação registrada.' : 'Pagamento registrado.'
    persistContracts(
      contracts.map((contract) => contract.id === receiptsContract.id ? { ...contract, receipts, status } : contract),
      message,
    )
    if (statusChanged) {
      setContractTab(status)
    }
    return undefined
  }

  async function setUnpaidClosure(date: string | null) {
    const contract = receiptsContract
    if (!contract || !ownsSelectedBase) return 'Contrato indisponível para encerrar ou reativar.'
    if (date !== null) {
      if (contract.status === 'closed' || !contract.date || !date || date < contract.date || date > today) {
        return 'Escolha uma data de encerramento entre o início do contrato e hoje.'
      }
      if (contract.receipts.some((receipt) => receipt.date ? receipt.date > date : receipt.month > date.slice(0, 7))) {
        return 'Escolha uma data igual ou posterior ao último pagamento registrado.'
      }
    } else if (!contract.closedWithoutPaymentOn) return 'Este contrato não tem encerramento sem pagamento para desfazer.'

    const status = date ? 'closed' : 'active'
    if (isSupabaseConfigured) {
      if (!supabase || !tenant || !contract.operationId) return 'Contrato indisponível para atualizar.'
      const { data, error } = await supabase.rpc('set_agreement_unpaid_closure', {
        p_tenant_id: tenant.id, p_operation_id: contract.operationId, p_closed_on: date,
      })
      if (error) return error.code === 'P0001' ? error.message : 'Não foi possível atualizar o encerramento.'
      if (data?.status !== status) return 'Não foi possível confirmar a alteração.'
    }
    persistContracts(contracts.map((item) => item.id === contract.id ? {
      ...item,
      status,
      pauseReason: undefined,
      closedWithoutPaymentOn: date ?? undefined,
      statusEvents: isSupabaseConfigured ? item.statusEvents : [
        ...(item.statusEvents ?? []), { id: Date.now(), date: date ?? today, status },
      ],
    } : item), date ? 'Contrato encerrado sem pagamento.' : 'Contrato reativado.')
    setContractTab(status)
    setCurrentPage(1)
  }

  async function removeContract(contract: Contract) {
    if (deletingContractId || clearingBase) return
    if (!ownsSelectedBase && (contract.receipts.length || contract.status === 'closed')) return
    if (!window.confirm(`Apagar o contrato ${contract.id} de ${contract.clientName} e seu histórico de pagamentos? O cadastro do cliente também será excluído se ele não tiver outros contratos.\n\nA exclusão é definitiva.`)) return

    setDeletingContractId(contract.id)
    try {
      if (isSupabaseConfigured) {
        if (!supabase || !tenant || !contract.operationId) {
          setSystemMessage('Contrato indisponível para exclusão.')
          return
        }
        if (ownsSelectedBase) {
          const { data, error } = await supabase.rpc('remove_contract_with_history', {
            p_tenant_id: tenant.id,
            p_operation_id: contract.operationId,
          })
          if (error || data !== true) {
            setSystemMessage(error?.code === 'P0001' ? error.message : 'Não foi possível confirmar a exclusão do contrato.')
            return
          }
        } else {
          const { data, error } = await supabase.from('operations').delete().eq('id', contract.operationId).eq('tenant_id', tenant.id).select('id')
          if (error || !data?.length) {
            setSystemMessage('Não foi possível remover o contrato.')
            return
          }
          if (contract.clientId) {
            await supabase.from('clients').delete().eq('id', contract.clientId).eq('tenant_id', tenant.id)
          }
        }
        setContracts((current) => current.filter(({ id }) => id !== contract.id))
        setContractsRevision((current) => current + 1)
        setSystemMessage('Contrato apagado.')
      } else {
        persistContracts(contracts.filter(({ id }) => id !== contract.id), 'Contrato apagado.')
      }
    } catch {
      setSystemMessage('Não foi possível confirmar a exclusão. Atualize a lista antes de tentar novamente.')
    } finally {
      setDeletingContractId(null)
    }
  }

  async function clearContracts(scope: 'all' | 'open') {
    if (!ownsSelectedBase || clearingBase || deletingContractId) return

    const complete = scope === 'all'
    const target = tenant ? `da empresa ${tenant.name}` : 'deste dispositivo'
    const description = complete
      ? `Apagar todos os clientes, contratos e históricos de pagamentos ${target}?`
      : `Apagar todos os contratos em aberto e seus históricos de pagamentos ${target}? Os clientes e os contratos encerrados serão mantidos.`
    if (!window.confirm(`${description}\n\nA exclusão é definitiva.`)) return

    const success = complete ? 'Base completa apagada.' : 'Base em aberto apagada.'
    setClearingBase(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase || !tenant) return
        const { data, error } = await supabase.rpc('clear_contract_base', { p_tenant_id: tenant.id, p_scope: scope })
        if (error || !data) {
          setSystemMessage(error?.code === 'P0001' ? error.message : 'Não foi possível confirmar a exclusão da base.')
          return
        }
        setContracts((current) => complete ? [] : current.filter(({ status }) => status === 'closed'))
        setContractsRevision((current) => current + 1)
        setSystemMessage(success)
      } else {
        persistContracts(complete ? [] : contracts.filter(({ status }) => status === 'closed'), success)
      }

      closeContractEdit()
      setContractTab('active')
      setQuery('')
      setCurrentPage(1)
    } catch {
      setSystemMessage('Não foi possível confirmar a exclusão. Atualize a lista antes de tentar novamente.')
    } finally {
      setClearingBase(false)
    }
  }

  function printReport() {
    setSystemMessage('Relatório pronto para impressão.')
    window.setTimeout(() => window.print(), 100)
  }

  if (authLoading) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <img className="auth-banner" src={brandLogoPath} alt="MTS AppJus" width={1721} height={624} />
          <strong>Carregando sua base segura...</strong>
        </section>
      </main>
    )
  }

  if (isSupabaseConfigured && !session) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <img className="auth-banner" src={brandLogoPath} alt="MTS AppJus" width={1721} height={624} />
          <div>
            <span className="eyebrow">Acesso unico por usuario</span>
            <h1>{authMode === 'sign-in' ? 'Entrar no sistema' : 'Criar minha base'}</h1>
            <p>Cada login acessa somente a propria base. O acesso e liberado manualmente apos Pix.</p>
          </div>
          <section className="payment-box" aria-label="Compra do sistema via Pix">
            <div>
              <span className="eyebrow">Compra do sistema</span>
              <strong>{pixAmount} uma vez so</strong>
              <p>Pix telefone: {pixDisplayPhone}. Envie o comprovante pelo WhatsApp para liberacao.</p>
            </div>
            <img src={pixQrPath} alt="QR Code Pix MTS AppJus" />
            <small className="pix-fallback">Se o QR nao abrir no banco, toque em Copiar Pix ou use a chave telefone {pixDisplayPhone}.</small>
            <div className="payment-actions">
              <button className="ghost-button" onClick={() => void copyPixPayload()} type="button">
                <Copy size={16} aria-hidden="true" />
                Copiar Pix
              </button>
              <a className="ghost-button" href={whatsappLink} rel="noreferrer" target="_blank">
                <Phone size={16} aria-hidden="true" />
                Enviar comprovante
              </a>
            </div>
          </section>
          <form className="auth-form" onSubmit={handleAuthSubmit}>
            {authMode === 'sign-up' ? (
              <FormField example="Exemplo: Jurídico Silva" id="account-name" label="Nome da empresa ou base">
                <input
                  id="account-name"
                  onChange={(event) => updateAuthForm('organizationName', event.target.value)}
                  required
                  value={authForm.organizationName}
                />
              </FormField>
            ) : null}
            <label>
              E-mail
              <input
                onChange={(event) => updateAuthForm('email', event.target.value)}
                required
                type="email"
                value={authForm.email}
              />
            </label>
            <FormField
              example={authMode === 'sign-up' ? 'Use pelo menos 6 caracteres.' : undefined}
              id="account-password"
              label="Senha"
            >
              <input
                id="account-password"
                minLength={6}
                onChange={(event) => updateAuthForm('password', event.target.value)}
                required
                type="password"
                value={authForm.password}
              />
            </FormField>
            <button className="primary-button full" type="submit">
              <ShieldCheck size={18} aria-hidden="true" />
              {authMode === 'sign-in' ? 'Entrar' : 'Criar conta'}
            </button>
          </form>
          <button
            className="auth-switch"
            onClick={() => setAuthMode((mode) => (mode === 'sign-in' ? 'sign-up' : 'sign-in'))}
            type="button"
          >
            {authMode === 'sign-in' ? 'Comprar e criar acesso' : 'Ja tenho acesso'}
          </button>
          <a className="auth-training" href={trainingPath} download>
            Baixar treinamento para WhatsApp
          </a>
          <span className="auth-message">{systemMessage}</span>
        </section>
      </main>
    )
  }

  if (isSupabaseConfigured && session && tenant && tenant.subscriptionStatus !== 'active' && !isAppAdmin) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <img className="auth-banner" src={brandLogoPath} alt="MTS AppJus" width={1721} height={624} />
          <div>
            <span className="eyebrow">Acesso aguardando liberacao</span>
            <h1>Pagamento Pix pendente</h1>
            <p>
              Seu usuario foi criado, mas o sistema so libera a base apos confirmacao manual do pagamento.
            </p>
          </div>
          <section className="payment-box" aria-label="Pagamento pendente via Pix">
            <div>
              <strong>{pixAmount} uma vez so</strong>
              <p>Status atual: {subscriptionStatusLabels[tenant.subscriptionStatus]}.</p>
              <p>Envie o comprovante pelo WhatsApp e aguarde a liberacao do login.</p>
            </div>
            <img src={pixQrPath} alt="QR Code Pix MTS AppJus" />
            <small className="pix-fallback">Se o QR nao abrir no banco, toque em Copiar Pix ou use a chave telefone {pixDisplayPhone}.</small>
            <div className="payment-actions">
              <button className="ghost-button" onClick={() => void copyPixPayload()} type="button">
                <Copy size={16} aria-hidden="true" />
                Copiar Pix
              </button>
              <a className="ghost-button" href={whatsappLink} rel="noreferrer" target="_blank">
                <Phone size={16} aria-hidden="true" />
                WhatsApp
              </a>
              <button className="ghost-button" onClick={() => void loadTenant(session)} type="button">
                Conferir liberacao
              </button>
            </div>
          </section>
          <button className="auth-switch" onClick={() => void handleSignOut()} type="button">
            Sair
          </button>
          <span className="auth-message">{systemMessage}</span>
        </section>
      </main>
    )
  }

  return (
    <main className="app-shell">
      <WorkspaceNavigation
        accountName={getAccountDisplayName(session, tenant?.name)}
        active={workspaceView.id}
        brandLogoPath={brandLogoPath}
        isAdmin={isAppAdmin}
        onSignOut={session ? () => void handleSignOut() : undefined}
      />

      <section className="workspace">
        <section aria-labelledby="workspace-title" className="workspace-page">
          {workspaceView.id === 'dashboard' ? (
            <section className="brand-hero" aria-label="MTS AppJus">
              <img src={brandLogoPath} alt="MTS AppJus" width={1721} height={624} />
            </section>
          ) : null}

          <header className="topbar">
            <h1 id="workspace-title" ref={workspaceHeading} tabIndex={-1}>{workspaceView.label}</h1>
            {workspaceView.id === 'contratos' && !editingContract ? (
              <button className="ghost-button new-contract-shortcut" onClick={() => intakeHeading.current?.focus()} type="button">
                <Plus size={16} aria-hidden="true" />
                Novo acordo
              </button>
            ) : null}
            {workspaceView.id === 'relatorio' ? (
              <button className="primary-button" disabled={isSupabaseConfigured && !analyticsReady} onClick={printReport} type="button">
                <Printer size={16} aria-hidden="true" />
                Imprimir relatório
              </button>
            ) : null}
          </header>

          <section className="system-message" aria-live="polite">
            {systemMessage}
          </section>
          {import.meta.env.PROD && isSupabaseConfigured && (ownsSelectedBase || isAppAdmin) ? <HealthNotice /> : null}

          {workspaceView.id === 'dashboard' ? (
            <FinancialDashboard
              today={today}
              onSaveContact={saveContactDates}
              contracts={portfolioContracts.map((contract) => {
                const phone = getWhatsAppPhone(contract.phone)
                return {
                  id: contract.id,
                  client: contract.clientName,
                  status: contract.status,
                  duration: contract.duration,
                  ...getReceiptTerms(contract),
                  statusEvents: contract.statusEvents,
                  lastContactedOn: contract.lastContactedOn,
                  followUpOn: contract.followUpOn,
                  whatsappUrl: phone ? `https://wa.me/${phone}` : undefined,
                }
              })}
            />
          ) : null}

          {workspaceView.id === 'contratos' ? (
            <section aria-label="Contratos e novo acordo" className="contracts-split">
              <article className="panel contracts-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Contratos cadastrados</h2>
                  </div>
                  {ownsSelectedBase ? (
                    <div className="base-clear-actions" role="group" aria-label="Apagar base">
                      <button className="ghost-button base-clear-all" disabled={clearingBase || Boolean(deletingContractId) || savingAgreement} onClick={() => void clearContracts('all')} type="button">
                        <Trash2 size={12} aria-hidden="true" />
                        Apagar base completa
                      </button>
                      <button className="ghost-button" disabled={clearingBase || Boolean(deletingContractId) || savingAgreement} onClick={() => void clearContracts('open')} type="button">
                        Apagar base em aberto
                      </button>
                    </div>
                  ) : null}
                </div>

                <label className="search-box">
                  <Search size={18} aria-hidden="true" />
                  <input
                    aria-label="Buscar contratos"
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar contratos"
                    value={query}
                  />
                </label>

                <div className="contract-list">
                  <div className="contract-tabs" aria-label="Filtrar contratos por status">
                    {([
                      { label: 'Todos', value: 'all' },
                      { label: 'Ativos', value: 'active' as ContractStatus },
                      { label: 'Pausados', value: 'paused' as ContractStatus },
                      { label: 'Inadimplentes', value: 'overdue' as ContractStatus },
                      { label: 'Encerrados', value: 'closed' as ContractStatus },
                    ] as const).map((tab) => {
                      const count =
                        usesServerPagination ? serverPage?.counts[tab.value] ?? 0
                          : tab.value === 'all' ? contracts.length : contracts.filter((contract) => contract.status === tab.value).length
                      return (
                        <button
                          className={contractTab === tab.value ? 'active' : undefined}
                          aria-pressed={contractTab === tab.value}
                          key={tab.value}
                          onClick={() => setContractTab(tab.value)}
                          type="button"
                        >
                          {tab.label}
                          <span>{count}</span>
                        </button>
                      )
                    })}
                  </div>
                  {usesServerPagination && (loadingContractPage || !serverPage) ? (
                    <div className="empty-state"><strong>{loadingContractPage ? 'Carregando contratos…' : 'Página de contratos indisponível'}</strong></div>
                  ) : pagedContracts.length > 0 ? (
                    pagedContracts.map((contract) => {
                      const reminderUrl = contract.status === 'closed' ? null : getDebtReminderUrl(contract)
                      const amounts = contractFinancials(getReceiptTerms(contract))
                      return (
                        <div className="contract-row" key={contract.id}>
                          <div className="contract-identity">
                            <strong>{contract.clientName}</strong>
                            <div className="contract-terms">
                              <time dateTime={contract.date} title="Data inicial">{formatDate(contract.date)}</time>
                              <span aria-hidden="true">·</span>
                              <span title="Porcentagem a receber">{contract.interestPercent === 0 ? 'Sem %' : `${contract.interestPercent}%`}</span>
                              <span aria-hidden="true">·</span>
                              <span title="Prazo">{formatDuration(contract.duration)}</span>
                            </div>
                            <button
                              aria-label={`Dados do cliente ${contract.clientName}`}
                              className="client-details-button"
                              onClick={() => void openClientDetails(contract)}
                              type="button"
                            >
                              Dados do cliente
                            </button>
                          </div>
                          <div className="contract-financials">
                            <strong className="contract-money contract-principal" data-label="Valor do contrato">{contract.value}</strong>
                            <strong className="contract-money contract-balance" data-label="Saldo do principal">{formatReceiptCents(amounts.balance)}</strong>
                            <strong className="contract-money" data-label="Juros mensais" title="Taxa do contrato aplicada ao saldo atual do principal">{formatReceiptCents(amounts.interest30)}</strong>
                            <strong className="contract-money" data-label="Juros acumulados">{formatReceiptCents(amounts.interest)}</strong>
                            <strong className="contract-money" data-label="Valor integral pago" title="Valor do principal após a quitação">{formatReceiptCents(amounts.paidPrincipal)}</strong>
                            <strong className="contract-money contract-total" data-label="Total recebido" title="Principal e juros efetivamente recebidos, incluindo pagamentos parciais">{formatReceiptCents(amounts.total)}</strong>
                          </div>
                          <div className="contract-state">
                            <span className={`status-badge status-${contract.status}`}>{contractStatusLabels[contract.status]}</span>
                            {contract.status === 'paused' && contract.pauseReason ? <small>{contract.pauseReason}</small> : null}
                            {contract.closedWithoutPaymentOn ? <small>Sem pagamento · {formatReceiptDay(contract.closedWithoutPaymentOn)}</small> : null}
                          </div>
                          <div className="row-actions">
                            <button
                              aria-label={`Pagamentos de ${contract.clientName}`}
                              className="icon-button contract-payment-button"
                              onClick={() => setReceiptsContractId(contract.id)}
                              title="Pagamentos e saldo"
                              type="button"
                            >
                              <Wallet size={14} aria-hidden="true" />
                            </button>
                            <button
                              className="icon-button contract-edit-button"
                              disabled={savingAgreement || clearingBase || Boolean(deletingContractId) || Boolean(editingContract)}
                              onClick={() => void openContractEdit(contract)}
                              type="button"
                              title="Editar contrato"
                              aria-label={`Editar contrato de ${contract.clientName} (${contract.id})`}
                            >
                              <Pencil size={14} aria-hidden="true" />
                            </button>
                            {reminderUrl ? (
                              <a
                                className="icon-button whatsapp-button"
                                href={reminderUrl}
                                rel="noreferrer"
                                target="_blank"
                                aria-label={`Enviar lembrete por WhatsApp para ${contract.clientName}`}
                              >
                                <MessageCircle size={14} aria-hidden="true" />
                              </a>
                            ) : (
                              <button
                                className="icon-button whatsapp-button"
                                disabled
                                title={contract.status === 'closed' ? 'Contrato encerrado' : 'Sem telefone válido para WhatsApp'}
                                type="button"
                                aria-label={`Sem telefone valido para ${contract.clientName}`}
                              >
                                <MessageCircle size={14} aria-hidden="true" />
                              </button>
                            )}
                            {contract.status !== 'closed' ? (
                              <button
                                className="icon-button"
                                disabled={savingAgreement || clearingBase || Boolean(deletingContractId) || Boolean(editingContract)}
                                onClick={() => void openContractEdit(contract, true)}
                                title="Alterar status"
                                type="button"
                                aria-label={`Alterar status de ${contract.clientName}`}
                              >
                                <SlidersHorizontal size={14} aria-hidden="true" />
                              </button>
                            ) : null}
                            <button
                              className="icon-button remove-button"
                              disabled={Boolean(deletingContractId) || clearingBase || (!ownsSelectedBase && (contract.receipts.length > 0 || contract.status === 'closed'))}
                              onClick={() => void removeContract(contract)}
                              type="button"
                              title="Apagar contrato"
                              aria-label={`Apagar contrato de ${contract.clientName}`}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="empty-state">
                      <strong>{baseCount ? 'Nenhum contrato para este filtro' : 'Nenhum contrato cadastrado'}</strong>
                    </div>
                  )}
                  {contractTab === 'closed' && matchingCount > 0 && !loadingContractPage ? (
                    <div className="contracts-total">
                      <span>Total pago no filtro</span>
                      <strong>{formatReceiptCents(usesServerPagination ? serverPage?.closed_paid_cents ?? 0 : sumReceipts(filteredContracts.flatMap(({ receipts }) => receipts)).totalCents)}</strong>
                    </div>
                  ) : null}
                  <ContractPagination page={currentPage} total={totalPages} onPageChange={setCurrentPage} />
                </div>
              </article>

              <article className="panel intake-panel" aria-labelledby="new-contract-heading">
                <h2 id="new-contract-heading" ref={intakeHeading} tabIndex={-1}>{editingContract ? `Editar contrato ${editingContract.id}` : 'Novo acordo'}</h2>
                <form className="intake-form" onSubmit={handleSubmit}>
                  {editMessage ? <p className="contract-edit-message" role="alert">{editMessage}</p> : null}
                  {loadingEdit && !editMessage ? <p className="contract-edit-message" role="status">Carregando contrato…</p> : null}
                  <fieldset disabled={loadingEdit || Boolean(editingContract && savingAgreement)}>
                    <legend>Cliente</legend>
                    <FormField id="client-name" label="Nome do cliente" example="Exemplo: Maria da Silva ou Silva Comércio Ltda." error={formErrors.clientName} wide>
                      <input
                        aria-describedby={formErrors.clientName ? 'client-name-error' : undefined}
                        aria-invalid={Boolean(formErrors.clientName)}
                        className={formErrors.clientName ? 'field-invalid' : undefined}
                        id="client-name"
                        onBlur={() => validateAndMarkField('clientName')}
                        onChange={(event) => updateForm('clientName', event.target.value)}
                        required
                        value={form.clientName}
                      />
                    </FormField>
                    <FormField id="client-document" label="CPF ou CNPJ" example="Opcional. Formato: 000.000.000-00 ou 00.000.000/0000-00." error={formErrors.documentNumber}>
                      <input
                        aria-describedby={formErrors.documentNumber ? 'client-document-error' : undefined}
                        aria-invalid={Boolean(formErrors.documentNumber)}
                        className={formErrors.documentNumber ? 'field-invalid' : undefined}
                        id="client-document"
                        inputMode="numeric"
                        onBlur={(event) => editingContract ? validateAndMarkField('documentNumber') : void lookupDocument(event.target.value)}
                        onChange={(event) => updateForm('documentNumber', event.target.value)}
                        value={form.documentNumber}
                      />
                    </FormField>
                    <FormField id="client-phone" label="Telefone" example="Opcional. Inclua o DDD para enviar lembretes pelo WhatsApp. Exemplo: (21) 99999-0000." error={formErrors.phone}>
                      <input
                        aria-describedby={formErrors.phone ? 'client-phone-error' : undefined}
                        aria-invalid={Boolean(formErrors.phone)}
                        className={formErrors.phone ? 'field-invalid' : undefined}
                        id="client-phone"
                        inputMode="tel"
                        onBlur={(event) => editingContract ? validateAndMarkField('phone') : void lookupPhone(event.target.value)}
                        onChange={(event) => updateForm('phone', event.target.value)}
                        value={form.phone}
                      />
                    </FormField>
                    <FormField id="client-email" label="E-mail" example="Opcional. Exemplo: cliente@example.com." error={formErrors.email} wide>
                      <input
                        aria-describedby={formErrors.email ? 'client-email-error' : undefined}
                        aria-invalid={Boolean(formErrors.email)}
                        className={formErrors.email ? 'field-invalid' : undefined}
                        id="client-email"
                        onBlur={() => validateAndMarkField('email')}
                        onChange={(event) => updateForm('email', event.target.value)}
                        type="email"
                        value={form.email}
                      />
                    </FormField>
                    <FormField
                      id="client-address"
                      label="Endereço (opcional)"
                      example="Exemplo: Rua das Flores, 120, ap. 302, Centro, Rio de Janeiro – RJ, CEP 20000-000."
                      wide
                    >
                      <input
                        autoComplete="off"
                        id="client-address"
                        maxLength={300}
                        onChange={(event) => updateForm('address', event.target.value)}
                        value={form.address}
                      />
                    </FormField>
                  </fieldset>

                  <fieldset disabled={loadingEdit || Boolean(editingContract && savingAgreement)}>
                    <legend>Dados do contrato</legend>
                    <FormField id="contract-value" label="Valor do contrato" example="Exemplo: R$ 1.250,00." error={formErrors.value}>
                      <input
                        aria-describedby={formErrors.value ? 'contract-value-error' : undefined}
                        aria-invalid={Boolean(formErrors.value)}
                        className={formErrors.value ? 'field-invalid' : undefined}
                        id="contract-value"
                        inputMode="decimal"
                        onBlur={() => validateAndMarkField('value')}
                        onChange={(event) => updateForm('value', event.target.value)}
                        required
                        value={form.value}
                      />
                    </FormField>
                    <FormField id="contract-interest" label="% a receber" example="R$ 100,00 com 30% gera R$ 30,00 de juros em 30 dias.">
                      <select
                        id="contract-interest"
                        onChange={(event) => updateForm('interestPercent', event.target.value)}
                        value={form.interestPercent}
                      >
                        {!interestPercentageOptions.includes(form.interestPercent) ? <option value={form.interestPercent}>{form.interestPercent}%</option> : null}
                        {interestPercentageOptions.map((percentage) => (
                          <option key={percentage} value={percentage}>
                            {percentage === 0 ? 'Sem porcentagem' : `${percentage}%`}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField id="contract-date" label="Data inicial" example="Data de início do contrato. É usada nos filtros por período." error={formErrors.date}>
                      <input
                        aria-describedby={formErrors.date ? 'contract-date-error' : undefined}
                        aria-invalid={Boolean(formErrors.date)}
                        className={formErrors.date ? 'field-invalid' : undefined}
                        id="contract-date"
                        onBlur={() => validateAndMarkField('date')}
                        onChange={(event) => updateForm('date', event.target.value)}
                        required
                        type="date"
                        value={form.date}
                      />
                    </FormField>
                    <FormField id="contract-duration" label="Prazo" example="Escolha o número de meses ou deixe o prazo indeterminado.">
                      <select
                        id="contract-duration"
                        onChange={(event) => updateForm('duration', event.target.value)}
                        value={form.duration}
                      >
                        {contractDurationOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField id="contract-status" label="Status" wide>
                      <select
                        id="contract-status"
                        disabled={editingContract?.status === 'closed'}
                        onChange={(event) => updateForm('status', event.target.value)}
                        value={form.status}
                      >
                        <option value="active">Ativo</option>
                        <option value="paused">Pausado</option>
                        <option value="overdue">Inadimplente</option>
                        {editingContract?.status === 'closed' ? <option value="closed">Encerrado</option> : null}
                      </select>
                    </FormField>
                    {form.status === 'paused' ? (
                      <FormField id="contract-pause-reason" label="Motivo da pausa" wide>
                        <input id="contract-pause-reason" maxLength={300} value={form.pauseReason}
                          onChange={(event) => updateForm('pauseReason', event.target.value)} />
                      </FormField>
                    ) : null}
                  </fieldset>

                  {showInterestHistory ? (
                    <fieldset className="agreement-history">
                      <legend>Juros retroativos</legend>
                      <div className="agreement-history-summary" aria-live="polite">
                        <strong>{formatReceiptCents(generatedDates.length * agreementFinancials.interest30)}</strong>
                        <span>Retroativos até {formatReceiptDay(lastHistoryDay)} · {generatedDates.length} {generatedDates.length === 1 ? 'vencimento' : 'vencimentos'}</span>
                      </div>
                      {ownsSelectedBase ? (
                      <label className="agreement-settlement-check">
                        <input
                          checked={includeReceivedInterest}
                          disabled={savingAgreement || generatedDates.length === 0}
                          onChange={(event) => setIncludeReceivedInterest(event.target.checked)}
                          type="checkbox"
                        />
                        Registrar juros que já recebi
                      </label>
                      ) : null}
                      {ownsSelectedBase && includeReceivedInterest ? (
                        <FormField id="interest-received-through" label="Recebimentos até" example="O sistema registra os juros dos vencimentos até esta data.">
                          <input
                            id="interest-received-through"
                            disabled={savingAgreement}
                            max={lastHistoryDay}
                            min={form.date}
                            onChange={(event) => setReceivedInterestCutoff(event.target.value)}
                            type="date"
                            value={historyThrough}
                          />
                        </FormField>
                      ) : null}
                    </fieldset>
                  ) : null}
                  <dl className="agreement-interest" aria-live="polite">
                    <div><dt>Juros 30D</dt><dd>{formatReceiptCents((editingContract ? editingContract.status === 'closed' : Boolean(closeDate)) ? 0 : agreementFinancials.interest30)}</dd></div>
                    <div><dt>{editingContract ? 'Juros acumulados' : 'Juros a registrar'}</dt><dd>{formatReceiptCents(editingContract ? agreementFinancials.interest : (recordHistory ? historyTotal : 0) + settledInterest)}</dd></div>
                  </dl>
                  {!editingContract ? <>
                  <label className="agreement-settlement-check">
                    <input
                      checked={Boolean(initialSettlement)}
                      disabled={savingAgreement}
                      onChange={(event) => {
                        setInitialSettlement(event.target.checked ? { date: today, interest: '' } : null)
                        if (event.target.checked) setInitialClosure(null)
                      }}
                      type="checkbox"
                    />
                    Contrato já quitado
                  </label>
                  {ownsSelectedBase ? (
                    <label className="agreement-settlement-check">
                      <input checked={initialClosure !== null} disabled={savingAgreement} type="checkbox" onChange={(event) => {
                        setInitialClosure(event.target.checked ? today : null)
                        if (event.target.checked) {
                          setInitialSettlement(null)
                          setIncludeReceivedInterest(false)
                        }
                      }} />
                      Encerrar sem pagamento (R$ 0,00)
                    </label>
                  ) : null}
                  {initialClosure !== null ? (
                    <FormField id="unpaid-closure-date" label="Data do encerramento" wide>
                      <input id="unpaid-closure-date" disabled={savingAgreement} min={form.date || undefined} max={today}
                        type="date" required value={initialClosure} onChange={(event) => setInitialClosure(event.target.value)} />
                    </FormField>
                  ) : null}
                  {initialSettlement ? (
                    <div className="agreement-settlement-fields">
                      <FormField id="settlement-date" label="Data da quitação">
                        <input
                          disabled={savingAgreement}
                          id="settlement-date"
                          max={today}
                          min={form.date || undefined}
                          onChange={(event) => setInitialSettlement({ ...initialSettlement, date: event.target.value })}
                          required
                          type="date"
                          value={initialSettlement.date}
                        />
                      </FormField>
                      <FormField id="settlement-interest" label={recordHistory ? 'Juros adicionais na quitação (R$)' : 'Juros recebidos (R$)'} example={recordHistory ? 'Informe somente juros extras recebidos na quitação. Os juros do período já estão incluídos.' : 'Preencha se houve juros pagos na quitação.'}>
                        <input
                          disabled={savingAgreement}
                          id="settlement-interest"
                          inputMode="decimal"
                          onChange={(event) => setInitialSettlement({ ...initialSettlement, interest: event.target.value })}
                          placeholder="0,00"
                          value={initialSettlement.interest}
                        />
                      </FormField>
                    </div>
                  ) : null}
                  </> : null}
                  <button className="primary-button full" disabled={savingAgreement || loadingEdit} type="submit">
                    <ShieldCheck size={18} aria-hidden="true" />
                    {savingAgreement ? 'Salvando…' : editingContract ? 'Salvar alterações' : recordHistory ? 'Salvar com juros recebidos' : 'Salvar contrato'}
                  </button>
                  {editingContract ? <button className="ghost-button contract-edit-cancel" disabled={savingAgreement} onClick={closeContractEdit} type="button">Cancelar edição</button> : null}
                </form>
              </article>
            </section>
          ) : null}

          {workspaceView.id === 'relatorio' ? (
            <ContractReport contracts={portfolioContracts.map((contract) => ({
              id: contract.id,
              client: contract.clientName,
              status: contract.status,
              statusLabel: contractStatusLabels[contract.status],
              rate: contract.interestPercent,
              monthlyActive: contract.status === 'active' && Boolean(contract.date) && contract.date.slice(0, 7) <= getCurrentMonthKey(),
              terms: getReceiptTerms(contract),
            }))} />
          ) : null}

          {workspaceView.id === 'liberacao' ? (
            <article className="panel admin-panel">
              <div className="panel-heading">
                <div>
                  <h2>Liberação de acessos Pix</h2>
                </div>
                <button className="ghost-button" onClick={() => void loadPendingAccess()} type="button">
                  Atualizar
                </button>
              </div>
              <div className="admin-list">
                {pendingAccess.length > 0 ? (
                  pendingAccess.map((access) => {
                    const accessTenant = Array.isArray(access.tenants) ? access.tenants[0] : access.tenants
                    return (
                      <div className="admin-row" key={access.id}>
                        <div>
                          <strong>{accessTenant?.name ?? 'Base sem nome'}</strong>
                          <span>{access.billing_email ?? 'sem e-mail'}</span>
                          <small>{subscriptionStatusLabels[access.status]}</small>
                        </div>
                        <button className="primary-button" onClick={() => void approveAccess(access.id)} type="button">
                          Liberar login
                        </button>
                      </div>
                    )
                  })
                ) : (
                  <p className="admin-empty">Nenhum acesso pendente.</p>
                )}
              </div>
            </article>
          ) : null}
        </section>

        <dialog
          aria-labelledby="client-details-title"
          className="client-dialog"
          ref={clientDialog}
          onClose={() => {
            clientDetailsRequest.current?.abort()
            setClientDetails(null)
            setAddressMessage('')
          }}
        >
          <div className="panel-heading">
            <h2 id="client-details-title">Dados do cliente</h2>
            <form method="dialog">
              <button aria-label="Fechar dados do cliente" className="icon-button" type="submit">
                <X size={18} aria-hidden="true" />
              </button>
            </form>
          </div>
          {clientDetails ? (
            <>
              <strong>{clientDetails.clientName}</strong>
              <dl>
                <dt>Contrato</dt>
                <dd>{clientDetails.id}</dd>
                <dt>CPF/CNPJ</dt>
                <dd>{displayInfo(clientDetails.documentNumber)}</dd>
                <dt>Telefone</dt>
                <dd>{displayInfo(clientDetails.phone)}</dd>
                <dt>E-mail</dt>
                <dd>{displayInfo(clientDetails.email)}</dd>
                <dt>Endereço</dt>
                <dd aria-live="polite">{addressMessage || clientDetails.address || 'Sem informação'}</dd>
              </dl>
            </>
          ) : null}
        </dialog>

        {receiptsContract ? (
          <ContractReceiptsDialog
            client={receiptsContract.clientName}
            status={receiptsContract.status}
            today={today}
            contract={getReceiptTerms(receiptsContract)}
            duration={receiptsContract.duration}
            onUnpaidClosure={ownsSelectedBase ? setUnpaidClosure : undefined}
            onRegisterHistory={allowExistingHistory ? registerExistingHistory : undefined}
            key={receiptsContract.id}
            onClose={() => setReceiptsContractId(null)}
            onRecord={recordReceipt}
          />
        ) : null}

        <WorkspaceFooter email={contactEmail} instagram={instagramHandle} whatsapp={whatsappLink} />
      </section>
    </main>
  )
}

export default App
