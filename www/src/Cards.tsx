import React, { useState } from 'react'
import type { FormEvent } from 'react'
import { dateIso, dateLabel, inputMoney, minor, money, send } from './api'
import type { Card, Offer } from './api'
import { cashbackCategories, categoryNames } from './categories'
import { Back, Button, Choice, Message, Row } from './ui'

const isCurrent = (offer: Offer, day: string) => offer.startDate <= day && offer.endDate >= day

function offerDetail(offer: Offer, today: string) {
  const start = dateLabel(offer.startDate)
  const end = dateLabel(offer.endDate)
  const period = offer.endDate < today ? `Действовало с ${start} по ${end}`
    : offer.startDate > today ? `Начнётся ${start} · до ${end}` : `Действует с ${start} по ${end}`
  const minimum = offer.minimumPurchaseMinor > 0 ? `\nМинимальная сумма покупки: ${money(offer.minimumPurchaseMinor)}` : ''
  if (offer.endDate < today) return period + minimum
  const cap = offer.capMinor === null ? 'Без лимита' : offer.remainingMinor === null
    ? 'Остаток лимита неизвестен' : `Остаток лимита: ${money(offer.remainingMinor)}`
  return period + minimum + '\n' + cap
}

export function Cards({ items, onAdd, onOpen }: {
  items: Card[]; onAdd: () => void; onOpen: (card: Card) => void
}) {
  return <section className="page">
    <h1 tabIndex={-1}>Карты</h1>
    {!items.length && <div className="surface"><p>Добавьте карту и её условия кешбэка.</p></div>}
    {!!items.length && <div className="surface compact">
      {items.map(card => <Choice key={card.id} title={card.name} onClick={() => onOpen(card)}/>)}
    </div>}
    <div className="actions"><Button onClick={onAdd}>Добавить карту</Button></div>
  </section>
}

export function CardDetails({ card, today, onBack, onAdd }: {
  card: Card; today: string; onBack: () => void; onAdd: (previous?: Offer) => void
}) {
  const current = card.offers.filter(offer => isCurrent(offer, today))
  const upcoming = card.offers.filter(offer => offer.startDate > today)
    .sort((left, right) => left.startDate.localeCompare(right.startDate))
  const past = card.offers.filter(offer => offer.endDate < today)
    .sort((left, right) => right.endDate.localeCompare(left.endDate))
  const renderOffer = (offer: Offer) => <Row key={offer.id} title={categoryNames(offer.mccs).join(', ')}
    detail={offerDetail(offer, today)} value={offer.rateBps / 100 + '%'}/>

  return <section className="page">
    <Back onClick={onBack}>К картам</Back>
    <h1 className="card-title" tabIndex={-1}>{card.name}</h1>
    <div className="surface card-item">
      {!card.offers.length && <p>Нет категорий</p>}
      {[...current, ...upcoming].map(renderOffer)}
      {!!past.length && <details className="past-offers">
        <summary>Прошедшие условия</summary>
        {past.map(renderOffer)}
      </details>}
      {!!past.length && !current.length && !upcoming.length &&
        <button type="button" className="text-button" onClick={() => onAdd(past[0])}>Обновить условия</button>}
    </div>
    <div className="actions"><Button onClick={() => onAdd()}>Добавить категорию</Button></div>
  </section>
}

export function CardForm({ onBack, onSave }: { onBack: () => void; onSave: (card: Card) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const card = await send<Card>('/cards', { name: name.trim() })
      onSave({ ...card, offers: card.offers ?? [] })
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось сохранить карту.')
    } finally { setBusy(false) }
  }
  return <form className="page" onSubmit={save}>
    <Back onClick={onBack}>К картам</Back>
    <h1 tabIndex={-1}>Новая карта</h1>
    <p className="subtle">Укажите банк или название карты, по которому узнаете её у кассы.</p>
    <label className="field">Название карты
      <input value={name} onChange={event => setName(event.target.value)} maxLength={60}
        placeholder="Например, Альфа-Банк" required/>
    </label>
    {error && <Message error>{error}</Message>}
    <div className="actions"><Button type="submit" disabled={busy || !name.trim()}>
      {busy ? 'Сохраняем…' : 'Сохранить'}
    </Button></div>
  </form>
}

export function OfferForm({ card, previous, onBack, onSave }: {
  card: Card; previous?: Offer; onBack: () => void; onSave: (offer: Offer) => void
}) {
  const today = new Date()
  const previousCategory = previous && cashbackCategories.find(({ mccs }) =>
    mccs.length === previous.mccs.length && mccs.every(code => previous.mccs.includes(code)),
  )
  const [category, setCategory] = useState(previousCategory?.id ?? (previous ? 'custom' : ''))
  const [mccs, setMccs] = useState(previous?.mccs.join(', ') ?? '')
  const [rate, setRate] = useState(previous ? String(previous.rateBps / 100) : '')
  const [minimum, setMinimum] = useState(inputMoney(previous?.minimumPurchaseMinor || null))
  const [limit, setLimit] = useState(inputMoney(previous?.capMinor ?? null))
  const [opening, setOpening] = useState('0')
  const [unknown, setUnknown] = useState(false)
  const [shared, setShared] = useState('')
  const [start, setStart] = useState(() => dateIso(new Date(today.getFullYear(), today.getMonth(), 1)))
  const [end, setEnd] = useState(() => dateIso(new Date(today.getFullYear(), today.getMonth() + 1, 0)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sharedOffers = card.offers.filter(offer => offer.capId && offer.startDate <= start && offer.endDate >= end)
  const caps = [...new Map(sharedOffers.map(offer => [offer.capId, offer])).values()]

  function selectCap(value: string) {
    setShared(value)
    const cap = caps.find(offer => offer.capId === value)
    if (!cap) return
    setLimit(inputMoney(cap.capMinor))
    setOpening(inputMoney(cap.openingUsedMinor))
    setUnknown(cap.openingUsedMinor === null)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!category) {
      setError('Выберите категорию кешбэка.')
      return
    }
    const codes = category === 'custom' ? [...new Set(mccs.split(/[\s,;]+/).filter(Boolean))]
      : cashbackCategories.find(item => item.id === category)?.mccs ?? []
    const rateBps = minor(rate)
    const minimumPurchaseMinor = minimum.trim() ? minor(minimum) : 0
    const capMinor = limit.trim() ? minor(limit) : null
    const openingUsedMinor = capMinor === null || unknown ? null : minor(opening)
    if (!codes.length || codes.some(code => !/^\d{4}$/.test(code))) {
      setError('Введите четырёхзначные коды MCC.')
      return
    }
    if (minimumPurchaseMinor === null) {
      setError('Введите минимальную сумму покупки в рублях и копейках или оставьте поле пустым.')
      return
    }
    if (rateBps === null || rateBps > 10000 || rateBps === 0 || !start || !end || start > end ||
        (limit.trim() && (capMinor === null || capMinor === 0)) ||
        (capMinor !== null && !unknown && openingUsedMinor === null)) {
      setError('Проверьте ставку, лимит и даты действия.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = await send<Offer>('/offers', {
        cardId: card.id, mccs: codes, rateBps, minimumPurchaseMinor, capMinor, openingUsedMinor, startDate: start, endDate: end,
        ...(shared ? { capId: shared } : {}),
      })
      onSave(saved)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось сохранить условия.')
    } finally { setBusy(false) }
  }

  return <form className="page" onSubmit={save}>
    <Back onClick={onBack}>К карте</Back>
    <h1 tabIndex={-1}>Новая категория</h1>
    <p className="subtle">{card.name}</p>
    <label className="field">Категория кешбэка
      <select value={category} onChange={event => setCategory(event.target.value)} required>
        <option value="" disabled>Выберите категорию</option>
        {cashbackCategories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        <option value="custom">Другие MCC</option>
      </select>
    </label>
    {category === 'custom' && <label className="field">MCC для кешбэка
      <input value={mccs} inputMode="text" onChange={event => setMccs(event.target.value)}
        placeholder="Например, 5411, 5499" required/>
    </label>}
    <div className="pair">
      <label className="field">Ставка, %
        <input value={rate} inputMode="decimal" onChange={event => setRate(event.target.value)} placeholder="5" required/>
      </label>
      <label className="field">Лимит, ₽
        <input value={limit} inputMode="decimal" onChange={event => setLimit(event.target.value)} readOnly={!!shared}
          placeholder="Без лимита"/>
      </label>
    </div>
    <label className="field">Минимальная сумма покупки, ₽
      <input value={minimum} onChange={event => setMinimum(event.target.value)} inputMode="decimal" placeholder="0,00"/>
    </label>
    <div className="pair">
      <label className="field">Начало периода
        <input type="date" value={start} onChange={event => { setStart(event.target.value); setShared('') }} required/>
      </label>
      <label className="field">Конец периода
        <input type="date" value={end} onChange={event => { setEnd(event.target.value); setShared('') }} required/>
      </label>
    </div>
    {!!caps.length && <label className="field">Как учитывать лимит
      <select value={shared} onChange={event => selectCap(event.target.value)}>
        <option value="">Отдельный лимит</option>
        {caps.map(offer => <option key={offer.id} value={offer.capId ?? ''}>
          Общий с категорией «{categoryNames(offer.mccs).join(', ')}» · {money(offer.capMinor)}
        </option>)}
      </select>
    </label>}
    {limit.trim() && <>
      {!unknown && <label className="field">Уже учтено, ₽
        <input value={opening} inputMode="decimal" onChange={event => setOpening(event.target.value)} readOnly={!!shared}/>
      </label>}
      <label className="check-label">
        <input type="checkbox" checked={unknown} disabled={!!shared} onChange={event => setUnknown(event.target.checked)}/>
        Не знаю, сколько уже учтено
      </label>
    </>}
    {error && <Message error>{error}</Message>}
    <div className="actions"><Button type="submit" variant="success" disabled={busy}>
      {busy ? 'Сохраняем…' : 'Сохранить категорию'}
    </Button></div>
  </form>
}
