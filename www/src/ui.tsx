import React, { useEffect, useId, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

type IconName = 'back' | 'check' | 'cards' | 'history' | 'receipt' | 'next'

export function Icon({ name }: { name: IconName }) {
  const shape = {
    back: <path d="m14 6-6 6 6 6M8 12h12"/>,
    check: <><path d="m3 10 9-7 9 7M5 9v11h14V9M10 20v-6h4v6"/></>,
    cards: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></>,
    history: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    receipt: <><path d="m5 3 2.5 2L10 3l2 2 2-2 2.5 2L19 3v18l-2.5-2-2.5 2-2-2-2 2-2.5-2L5 21zM9 10h6m-6 4h6"/></>,
    next: <path d="m10 6 6 6-6 6"/>,
  }[name]
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'secondary' | 'success' }
export function Button({ variant, className = '', type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={['button', variant, className].filter(Boolean).join(' ')} {...props}/>
}

export function Back({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button className="back" type="button" onClick={onClick} disabled={disabled}><Icon name="back"/>{children}</button>
}

export function Message({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p className={error ? 'message message-error' : 'message'} role={error ? 'alert' : 'status'}>{children}</p>
}

export function DecisionDialog({ title, description, children, onCancel, busy, error }: {
  title: string; description: string; children: ReactNode; onCancel: () => void; busy: boolean; error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const nativeModal = typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function'

  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    if (nativeModal) element?.showModal()
    cancel.current?.focus()
    return () => {
      if (nativeModal) element?.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [nativeModal])

  useEffect(() => {
    if (busy) dialog.current?.focus()
  }, [busy])

  return <>
    {!nativeModal && <div className="decision-backdrop" aria-hidden="true"/>}
    <dialog ref={dialog} className={nativeModal ? 'decision-dialog' : 'decision-dialog decision-fallback'}
      role="dialog" tabIndex={-1} open={nativeModal ? undefined : true} aria-modal="true"
      aria-labelledby={titleId} aria-describedby={descriptionId} aria-busy={busy}
      onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}
      onKeyDown={event => {
        if (nativeModal) return
        if (event.key === 'Escape') {
          event.preventDefault()
          if (!busy) onCancel()
        }
        if (event.key !== 'Tab') return
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        const first = buttons[0]
        const last = buttons[buttons.length - 1]
        const active = document.activeElement
        if (!first || active === event.currentTarget || (event.shiftKey ? active === first : active === last)) {
          event.preventDefault()
          const target = event.shiftKey ? last : first
          target?.focus()
        }
      }}>
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId} className="subtle">{description}</p>
      {error && <Message error>{error}</Message>}
      <div className="decision-actions">
        {children}
        <button ref={cancel} type="button" className="text-button centered" disabled={busy} onClick={onCancel}>Отмена</button>
      </div>
    </dialog>
  </>
}

export function Choice({ title, detail, action, onClick }: {
  title: string; detail?: string; action?: string; onClick: () => void
}) {
  return <button className="choice" type="button" onClick={onClick}>
    <span><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
    {action ? <span className="choice-action">{action}</span> : <Icon name="next"/>}
  </button>
}

export function Row({ title, detail, value }: { title: string; detail?: string; value: ReactNode }) {
  return <div className="row"><span><strong>{title}</strong>{detail && <small>{detail}</small>}</span><b>{value}</b></div>
}
