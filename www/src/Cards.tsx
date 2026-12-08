import React, { useState } from 'react'
import type { FormEvent } from 'react'
import { dateIso, dateLabel, inputMoney, minor, money, send } from './api'
import type { Card, Offer } from './api'
import { Back, Button, Message, Row } from './ui'

const periodFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const isCurrent = (offer: Offer, day: string) => offer.startDate <= day && offer.endDate >= day

export function Cards({ items, today, onAdd, onTerms }: {
  items: Card[]; today: string; onAdd: () => void; onTerms: (card: Card, previous?: Offer) => void
}) {
  return <section className="page">
    <h1 tabIndex={-1}>Карты</h1>
    <p className="subtle">Условия на {periodFormat.format(new Date(today + 'T00:00:00Z'))}</p>
    {!items.length && <div className="surface"><p>Добавьте карту и её условия кешбэка.</p></div>}
    {items.map(card => {
      const current = card.offers.filter(offer => isCurrent(offer, today))
      const previous = [...card.offers].filter(offer => offer.endDate < today)
        .sort((left, right) => right.endDate.localeCompare(left.endDate))[0]
      return <article className="surface card-item" key={card.id}>
        <h2>{card.name}</h2>
        {current.map(offer => <Row key={offer.id} title={offer.rateBps / 100 + '%'}
          detail={'MCC ' + offer.mccs.join(', ') + ' · до ' + dateLabel(offer.endDate)}
          value={offer.capMinor === null ? 'Без лимита' : offer.remainingMinor === null
            ? 'Остаток неизвестен' : money(offer.remainingMinor)}/>)}
        {!current.length && <p className="chip">{previous ? 'Нужно обновить условия' : 'Нет условий на этот период'}</p>}
        <button type="button" className="text-button" onClick={() => onTerms(card, current.length ? undefined : previous)}>
          {previous && !current.length ? 'Обновить условия' : 'Добавить условия'}
        </button>
      </article>
    })}
    <div className="actions"><Button onClick={onAdd}>Добавить карту</Button></div>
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
    <h1 tabIndex={-1}>Добавить карту</h1>
    <p className="subtle">Выберите название, по которому узнаете карту у кассы.</p>
    <label className="field">Название карты
      <input value={name} onChange={event => setName(event.target.value)} maxLength={60}
        placeholder="Например, Продукты" required/>
    </label>
    {error && <Message error>{error}</Message>}
    <div className="actions"><Button type="submit" disabled={busy || !name.trim()}>
      {busy ? 'Сохраняем…' : 'Продолжить к условиям'}
    </Button></div>
  </form>
}

export function OfferForm({ card, previous, onBack, onSave }: {
  card: Card; previous?: Offer; onBack: () => void; onSave: () => void
}) {
  const today = new Date()
  const [mccs, setMccs] = useState(previous?.mccs.join(', ') ?? '')
  const [rate, setRate] = useState(previous ? String(previous.rateBps / 100) : '')
  const [limit, setLimit] = useState(inputMoney(previous?.capMinor ?? null))
  const [opening, setOpening] = useState('0')
  const [unknown, setUnknown] = useState(false)
  const [shared, setShared] = useState('')
  const [start, setStart] = useState(() => dateIso(new Date(today.getFullYear(), today.getMonth(), 1)))
  const [end, setEnd] = useState(() => dateIso(new Date(today.getFullYear(), today.getMonth() + 1, 0)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sharedOffers = card.offers.filter(offer => offer.capId && offer.startDate === start && offer.endDate === end)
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
    const codes = [...new Set(mccs.split(/[\s,;]+/).filter(Boolean))]
    const rateBps = minor(rate)
    const capMinor = limit.trim() ? minor(limit) : null
    const openingUsedMinor = capMinor === null || unknown ? null : minor(opening)
    if (!codes.length || codes.some(code => !/^\d{4}$/.test(code))) {
      setError('Введите четырёхзначные коды MCC.')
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
      await send<Offer>('/offers', {
        cardId: card.id, mccs: codes, rateBps, capMinor, openingUsedMinor, startDate: start, endDate: end,
        ...(shared ? { capId: shared } : {}),
      })
      onSave()
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось сохранить условия.')
    } finally { setBusy(false) }
  }

  return <form className="page" onSubmit={save}>
    <Back onClick={onBack}>К картам</Back>
    <h1 tabIndex={-1}>Условия кешбэка</h1>
    <p className="subtle">{card.name}</p>
    <label className="field">MCC для кешбэка
      <input value={mccs} inputMode="text" onChange={event => setMccs(event.target.value)}
        placeholder="Например, 5411, 5499" required/>
    </label>
    <div className="pair">
      <label className="field">Ставка, %
        <input value={rate} inputMode="decimal" onChange={event => setRate(event.target.value)} placeholder="5" required/>
      </label>
      <label className="field">Лимит, ₽
        <input value={limit} inputMode="decimal" onChange={event => setLimit(event.target.value)} readOnly={!!shared}
          placeholder="Без лимита"/>
      </label>
    </div>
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
          Общий с MCC {offer.mccs.join(', ')} · {money(offer.capMinor)}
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
      {busy ? 'Сохраняем…' : 'Сохранить условия'}
    </Button></div>
  </form>
}
