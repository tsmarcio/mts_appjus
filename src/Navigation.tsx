import { useRef, useState } from 'react'
import { Calculator, FileLock2, LayoutDashboard, LogOut, Menu, Printer, ShieldCheck, X } from 'lucide-react'
import { workspaceViewIds, workspaceViews } from './workspaceRoutes'
import type { WorkspaceView } from './workspaceRoutes'
import './Navigation.css'

const viewIcons = {
  dashboard: LayoutDashboard,
  contratos: FileLock2,
  relatorio: Printer,
  liberacao: ShieldCheck,
}

const calculatorKeys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '-', '0', ',', '.', '+']

function SidebarCalculator({ open }: { open: boolean }) {
  const [value, setValue] = useState('')

  function append(key: string) {
    setValue((current) => (current === 'Erro' ? '' : current) + key)
  }

  function calculate() {
    const expression = value.replaceAll(',', '.').replaceAll('×', '*').replaceAll('÷', '/')
    if (!expression || !/^[\d+\-*/().\s%]+$/.test(expression)) {
      setValue('Erro')
      return
    }

    try {
      const result = Function(`"use strict"; return (${expression})`)() as unknown
      setValue(typeof result === 'number' && Number.isFinite(result) ? String(result).replace('.', ',') : 'Erro')
    } catch {
      setValue('Erro')
    }
  }

  return (
    <section aria-label="Calculadora" className="quick-calculator sidebar-calculator" data-open={open} id="sidebar-calculator">
      <input
        aria-label="Visor da calculadora"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') calculate()
        }}
        placeholder="0"
        value={value}
      />
      <div>
        {calculatorKeys.map((key) => (
          <button key={key} onClick={() => append(key)} type="button">{key}</button>
        ))}
        <button aria-label="Limpar visor" onClick={() => setValue('')} type="button">C</button>
        <button onClick={() => append('/100')} type="button">%</button>
        <button className="equals" onClick={calculate} type="button">=</button>
      </div>
    </section>
  )
}

export function WorkspaceNavigation({ active, brandLogoPath, isAdmin, accountName, onSignOut }: {
  active: WorkspaceView
  brandLogoPath: string
  isAdmin: boolean
  accountName?: string
  onSignOut?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [calculatorOpen, setCalculatorOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const calculatorToggle = useRef<HTMLButtonElement>(null)

  return (
    <aside
      className="sidebar workspace-navigation"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (open) {
            setOpen(false)
            toggle.current?.focus()
          }
          if (calculatorOpen) {
            setCalculatorOpen(false)
            calculatorToggle.current?.focus()
          }
        }
      }}
    >
      <div className="workspace-navigation-header">
        <a className="brand workspace-brand" href="#dashboard" onClick={() => {
          setOpen(false)
          setCalculatorOpen(false)
        }}>
          <span className="brand-logo-frame">
            <img className="brand-logo" src={brandLogoPath} alt="" />
          </span>
          <div>
            <strong>MTS AppJus</strong>
            {accountName ? <span className="workspace-account-name">{accountName}</span> : null}
          </div>
        </a>
        <div className="workspace-navigation-actions">
          <button
            aria-controls="sidebar-calculator"
            aria-expanded={calculatorOpen}
            aria-label="Calculadora"
            className="workspace-menu-toggle"
            onClick={() => {
              setOpen(false)
              setCalculatorOpen(!calculatorOpen)
            }}
            ref={calculatorToggle}
            type="button"
          >
            <Calculator size={18} aria-hidden="true" />
          </button>
          <button
            aria-controls="workspace-menu"
            aria-expanded={open}
            className="workspace-menu-toggle"
            onClick={() => {
              setCalculatorOpen(false)
              setOpen(!open)
            }}
            ref={toggle}
            type="button"
          >
            {open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            Menu
          </button>
        </div>
      </div>
      <nav aria-label="Navegação principal" className="workspace-menu" data-open={open} id="workspace-menu">
        {workspaceViewIds.filter((view) => view !== 'liberacao' || isAdmin).map((view) => {
          const Icon = viewIcons[view]
          return (
            <a aria-current={active === view ? 'page' : undefined} href={`#${view}`} key={view} onClick={() => setOpen(false)}>
              <Icon size={18} aria-hidden="true" />
              {workspaceViews[view]}
            </a>
          )
        })}
        {onSignOut ? (
          <button className="workspace-sign-out" onClick={onSignOut} type="button">
            <LogOut size={16} aria-hidden="true" />
            Sair
          </button>
        ) : null}
      </nav>
      <SidebarCalculator open={calculatorOpen} />
    </aside>
  )
}
