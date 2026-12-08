import React from 'react'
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

export function Back({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button className="back" type="button" onClick={onClick}><Icon name="back"/>{children}</button>
}

export function Message({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p className={error ? 'message message-error' : 'message'} role={error ? 'alert' : 'status'}>{children}</p>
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
