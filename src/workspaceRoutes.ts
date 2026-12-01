import { useSyncExternalStore } from 'react'

export const workspaceViews = {
  dashboard: 'Dashboard',
  contratos: 'Contratos',
  relatorio: 'Relatório',
  liberacao: 'Liberar acessos',
} as const

export type WorkspaceView = keyof typeof workspaceViews
export const workspaceViewIds = Object.keys(workspaceViews) as WorkspaceView[]

function observeLocation(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function getHash() {
  return window.location.hash
}

export function useWorkspaceView(isAdmin: boolean) {
  const hash = useSyncExternalStore(observeLocation, getHash)
  const requested = hash === '#cadastro' ? 'contratos' : workspaceViewIds.find((view) => hash === `#${view}`)
  const id = requested && (requested !== 'liberacao' || isAdmin) ? requested : 'dashboard'
  return { id, label: workspaceViews[id] }
}
