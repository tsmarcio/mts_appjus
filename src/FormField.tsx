import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CircleHelp } from 'lucide-react'
import './FormField.css'

export function FormField({ id, label, example, error, children, wide }: {
  id: string
  label: string
  example?: string
  error?: string
  children: ReactNode
  wide?: boolean
}) {
  const [exampleOpen, setExampleOpen] = useState(false)
  const helpRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!exampleOpen) return

    function dismissOnOutsidePress(event: PointerEvent) {
      if (event.target instanceof Node && !helpRef.current?.contains(event.target)) {
        setExampleOpen(false)
      }
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setExampleOpen(false)
    }

    document.addEventListener('pointerdown', dismissOnOutsidePress)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOnOutsidePress)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [exampleOpen])

  return (
    <div
      className={wide ? 'form-field form-field-wide' : 'form-field'}
      onPointerEnter={(event) => {
        if (example && event.pointerType === 'mouse') setExampleOpen(true)
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse' && !helpRef.current?.querySelector(':focus-visible')) {
          setExampleOpen(false)
        }
      }}
    >
      <div className="form-field-heading">
        <label htmlFor={id}>{label}</label>
        {example ? (
          <span className="field-help" ref={helpRef}>
            <button
              aria-controls={`${id}-example`}
              aria-describedby={exampleOpen ? `${id}-example` : undefined}
              aria-expanded={exampleOpen}
              aria-label={`Exemplo para ${label}`}
              onBlur={() => setExampleOpen(false)}
              onClick={() => setExampleOpen(true)}
              onFocus={(event) => {
                if (event.currentTarget.matches(':focus-visible')) setExampleOpen(true)
              }}
              type="button"
            >
              <CircleHelp size={15} aria-hidden="true" />
            </button>
            <span className="field-example" hidden={!exampleOpen} id={`${id}-example`} role="tooltip">
              {example}
            </span>
          </span>
        ) : null}
      </div>
      {children}
      {error ? <small className="field-error" id={`${id}-error`}>{error}</small> : null}
    </div>
  )
}
