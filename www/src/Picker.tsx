import React, { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { request, selectedName, send } from './api'
import type { Branch, Merchant, Resolution, Selection } from './api'
import { Back, Button, Choice, Message } from './ui'

type FindState<T> = { state: 'idle' | 'loading' | 'ready' | 'error'; items: T[] }
type Candidate = { merchantId: string; branchId?: string; name: string; address?: string }
const empty = { state: 'idle', items: [] } as const

export default function Picker({ date, amountMinor, cardId, purchaseId, query, onQuery, onBack, onPick, force, context }: {
  date: string; amountMinor?: number; cardId?: string; purchaseId?: string
  query: string; onQuery: (value: string) => void; onBack: () => void
  onPick: (selection: Selection) => void; force?: Resolution; context: string
}) {
  const [results, setResults] = useState<FindState<Merchant>>({ ...empty, items: [] })
  const [submitted, setSubmitted] = useState(query)
  const [retry, setRetry] = useState(0)
  const [branchParent, setBranchParent] = useState<Selection | null>(
    force?.status === 'branch_required' ? force.merchant : null,
  )
  const [branchQuery, setBranchQuery] = useState('')
  const [branches, setBranches] = useState<FindState<Branch>>({ ...empty, items: [] })
  const [resolution, setResolution] = useState(force?.status === 'unknown' ? 'unknown' : '')
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const sequence = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [branchParent])
  useEffect(() => () => { sequence.current += 1 }, [])

  useEffect(() => {
    const controller = new AbortController()
    setResults({ state: 'loading', items: [] })
    request<Merchant[]>('/merchants?q=' + encodeURIComponent(submitted), { signal: controller.signal })
      .then(items => { if (!controller.signal.aborted) setResults({ state: 'ready', items }) })
      .catch(() => { if (!controller.signal.aborted) setResults({ state: 'error', items: [] }) })
    return () => controller.abort()
  }, [submitted, retry])

  useEffect(() => {
    if (!branchParent) return
    const controller = new AbortController()
    setBranches({ state: 'loading', items: [] })
    request<Branch[]>('/merchants/' + encodeURIComponent(branchParent.merchantId) +
      '/branches?q=' + encodeURIComponent(branchQuery), { signal: controller.signal })
      .then(items => { if (!controller.signal.aborted) setBranches({ state: 'ready', items }) })
      .catch(() => { if (!controller.signal.aborted) setBranches({ state: 'error', items: [] }) })
    return () => controller.abort()
  }, [branchParent, branchQuery, retry])

  async function resolve(location: Candidate) {
    const version = ++sequence.current
    setCandidate(location)
    setResolution('loading')
    try {
      const match = await send<Resolution>('/resolve', {
        merchantId: location.merchantId, branchId: location.branchId, date, cardId, amountMinor, purchaseId,
      })
      if (sequence.current !== version) return
      if (match.status === 'resolved') {
        onPick(match.merchant)
        return
      }
      if (match.status === 'branch_required') {
        setBranchParent(match.merchant)
        setBranchQuery('')
        setResolution('')
      } else {
        setResolution('unknown')
      }
    } catch {
      if (sequence.current === version) setResolution('error')
    }
  }

  function cancelPick() {
    sequence.current += 1
    setResolution('')
    setCandidate(null)
  }

  function showSearch() {
    cancelPick()
    setBranchParent(null)
  }

  function search(event: FormEvent) {
    event.preventDefault()
    cancelPick()
    setSubmitted(query)
    setRetry(previous => previous + 1)
  }

  const title = branchParent ? 'Выбрать точку' : 'Найти магазин'

  return <section className="page picker">
    <Back onClick={branchParent ? showSearch : onBack}>{branchParent ? 'К поиску' : 'Назад'}</Back>
    <h1 tabIndex={-1} ref={heading}>{title}</h1>
    <p className="subtle">{context}</p>
    {branchParent ? <>
      <p className="strong">{selectedName(branchParent)}</p>
      <p className="subtle">В этой сети кешбэк может зависеть от точки.</p>
      <label className="search-label">Улица или адрес точки
        <input type="search" autoComplete="off" placeholder="Например, Полевая" value={branchQuery}
          onChange={event => { cancelPick(); setBranchQuery(event.target.value) }}/>
      </label>
    </> : <form className="search-form" onSubmit={search}>
      <label className="search-label">Название магазина или сети
        <input type="search" autoComplete="off" placeholder="Например, Лавка" value={query}
          onChange={event => { cancelPick(); onQuery(event.target.value); setSubmitted(event.target.value) }}/>
      </label>
      <Button type="submit">Найти</Button>
    </form>}

    {resolution === 'loading' && <p role="status" className="subtle">Проверяем категорию магазина…</p>}
    {resolution === 'unknown' && <Message>По этому магазину нет данных. Выберите другой магазин или точку.</Message>}
    {resolution === 'error' && <div>
      <Message error>Не удалось проверить магазин. Данные покупки сохранены.</Message>
      {candidate && <Button variant="secondary" onClick={() => resolve(candidate)}>Повторить проверку</Button>}
    </div>}

    {branchParent ? <>
      {branches.state === 'loading' && <p role="status" className="subtle">Ищем точки…</p>}
      {branches.state === 'error' && <>
        <Message error>Не удалось загрузить список точек.</Message>
        <Button variant="secondary" onClick={() => setRetry(previous => previous + 1)}>Повторить поиск</Button>
      </>}
      {branches.state === 'ready' && (branches.items.length ? <div className="surface compact">
        {branches.items.map(branch => <Choice key={branch.id} title={branch.address} detail={branch.name}
          action="Выбрать" onClick={() => resolve({ merchantId: branch.merchantId, branchId: branch.id,
            name: branch.name, address: branch.address })}/>)}
      </div> : <Message>Точки не найдены. Проверьте адрес.</Message>)}
    </> : <>
      {results.state === 'loading' && <p role="status" className="subtle">Ищем магазины…</p>}
      {results.state === 'error' && <>
        <Message error>Не удалось найти магазины.</Message>
        <Button variant="secondary" onClick={() => setRetry(previous => previous + 1)}>Повторить поиск</Button>
      </>}
      {results.state === 'ready' && (results.items.length ? <div className="surface compact">
        {results.items.map(merchant => <Choice key={merchant.id} title={merchant.name}
          detail={merchant.address ?? (merchant.kind === 'chain' ? 'Сеть магазинов' : undefined)}
          action="Выбрать" onClick={() => resolve({ merchantId: merchant.id, name: merchant.name, address: merchant.address })}/>)}
      </div> : <Message>Магазины не найдены. Проверьте название.</Message>)}
    </>}
  </section>
}
