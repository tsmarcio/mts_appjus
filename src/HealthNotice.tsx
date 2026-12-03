import { useEffect, useState } from 'react'

type Unavailable = 'site' | 'database'

export function HealthNotice() {
  const [unavailable, setUnavailable] = useState<Unavailable | null>(null)

  useEffect(() => {
    let failures = 0
    let inFlight: AbortController | undefined
    let stopped = false
    async function check() {
      if (document.hidden || inFlight || stopped) return
      const request = new AbortController()
      inFlight = request
      const timeout = window.setTimeout(() => request.abort(), 8000)
      let failure: Unavailable | null
      try {
        const response = await fetch('/healthz', {
          cache: 'no-store',
          signal: request.signal,
        })
        const data = await response.json()
        failure = response.ok && data.database === 'available' ? null
          : response.status === 503 && data.database === 'unavailable' ? 'database' : 'site'
      } catch {
        failure = 'site'
      } finally {
        window.clearTimeout(timeout)
        inFlight = undefined
      }
      if (stopped) return
      failures = failure ? failures + 1 : 0
      if (!failure || failures >= 2) setUnavailable(failure)
    }
    void check()
    const interval = window.setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      stopped = true
      inFlight?.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  if (!unavailable) return null
  return (
    <p className="system-message" role="status">
      {unavailable === 'database'
        ? 'O banco de dados está indisponível no momento.'
        : 'Não foi possível conectar ao MTS AppJus.'}
    </p>
  )
}
