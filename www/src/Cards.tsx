import React, { useState } from 'react'
import type { FormEvent } from 'react'
import { dateIso, dateLabel, inputMoney, minor, money, remove, send } from './api'
import type { Card, Offer } from './api'
import { cashbackCategories, categoryNames } from './categories'
import { Back, Button, Choice, DecisionDialog, Icon, Message } from './ui'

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

export function CardDetails({ card, today, onBack, onAdd, onEdit, onEditOffer, onDelete }: {
  card: Card; today: string; onBack: () => void; onAdd: (previous?: Offer) => void
  onEdit: () => void; onEditOffer: (offer: Offer) => void; onDelete: (id: string) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = card.offers.filter(offer => isCurrent(offer, today))
  const upcoming = card.offers.filter(offer => offer.startDate > today)
    .sort((left, right) => left.startDate.localeCompare(right.startDate))
  const past = card.offers.filter(offer => offer.endDate < today)
    .sort((left, right) => right.endDate.localeCompare(left.endDate))
  const renderOffer = (offer: Offer) => <button key={offer.id} type="button" className="choice offer-entry"
    onClick={() => onEditOffer(offer)}>
    <span><strong>{categoryNames(offer.mccs).join(', ')}</strong><small>{offerDetail(offer, today)}</small></span>
    <b>{offer.rateBps / 100}%</b><Icon name="next"/>
  </button>

  async function deleteCard() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await remove('/cards/' + encodeURIComponent(card.id))
      onDelete(card.id)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось удалить карту.')
    } finally { setBusy(false) }
  }

  return <section className="page">
    <Back onClick={onBack}>К картам</Back>
    <h1 className="card-title" tabIndex={-1}>{card.name}</h1>
    <div className="card-manage">
      <button type="button" className="text-button" onClick={onEdit}>Редактировать карту</button>
      <button type="button" className="text-button destructive-action" onClick={() => {
        setError('')
        setConfirming(true)
      }}>Удалить карту</button>
    </div>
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
    {confirming && <DecisionDialog title={`Удалить карту «${card.name}»?`}
      description="Карта и её категории исчезнут из новых расчётов. Записанные покупки и их кешбэк сохранятся в истории."
      busy={busy} error={error} onCancel={() => setConfirming(false)}>
      <Button className="danger" disabled={busy} onClick={deleteCard}>{busy ? 'Удаляем…' : 'Удалить карту'}</Button>
    </DecisionDialog>}
  </section>
}

export function CardForm({ card, onBack, onSave }: { card?: Card; onBack: () => void; onSave: (card: Card) => void }) {
  const [name, setName] = useState(card?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await send<Pick<Card, 'id' | 'name'>>(card ? '/cards/' + encodeURIComponent(card.id) : '/cards',
        { name: name.trim() }, card ? 'PUT' : 'POST')
      onSave({ ...saved, offers: card?.offers ?? [] })
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось сохранить карту.')
    } finally { setBusy(false) }
  }
  return <form className="page" onSubmit={save}>
    <Back onClick={onBack} disabled={busy}>{card ? 'К карте' : 'К картам'}</Back>
    <h1 tabIndex={-1}>{card ? 'Редактировать карту' : 'Новая карта'}</h1>
    <p className="subtle">{card ? 'Новое название появится и в истории покупок.'
      : 'Укажите банк или название карты, по которому узнаете её у кассы.'}</p>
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

type OfferInput = Pick<Offer, 'rateBps' | 'minimumPurchaseMinor' | 'mccs' | 'startDate' | 'endDate' |
  'capMinor' | 'openingUsedMinor' | 'capId'> & { cardId: string }
type HistoryMode = 'future' | 'recalculate'

export function OfferForm({ card, previous, editing, onBack, onSave, onDelete }: {
  card: Card; previous?: Offer; editing?: Offer; onBack: () => void; onSave: (offer: Offer) => void
  onDelete: (id: string) => void
}) {
  const today = new Date()
  const template = editing ?? previous
  const templateCategory = template && cashbackCategories.find(({ mccs }) =>
    mccs.length === template.mccs.length && mccs.every(code => template.mccs.includes(code)),
  )
  const otherOffers = card.offers.filter(offer => offer.id !== editing?.id)
  const editingShared = editing?.capId && (editing.sharedCap || otherOffers.some(offer => offer.capId === editing.capId))
    ? editing : undefined
  const [category, setCategory] = useState(templateCategory?.id ?? (template ? 'custom' : ''))
  const [mccs, setMccs] = useState(template?.mccs.join(', ') ?? '')
  const [rate, setRate] = useState(template ? inputMoney(template.rateBps) : '')
  const [minimum, setMinimum] = useState(inputMoney(template?.minimumPurchaseMinor || null))
  const [limit, setLimit] = useState(inputMoney(template?.capMinor ?? null))
  const [opening, setOpening] = useState(inputMoney(editing?.openingUsedMinor ?? 0))
  const [unknown, setUnknown] = useState(!!editing && editing.capMinor !== null && editing.openingUsedMinor === null)
  const [shared, setShared] = useState(editingShared?.capId ?? '')
  const [start, setStart] = useState(() => editing?.startDate ?? dateIso(new Date(today.getFullYear(), today.getMonth(), 1)))
  const [end, setEnd] = useState(() => editing?.endDate ?? dateIso(new Date(today.getFullYear(), today.getMonth() + 1, 0)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<OfferInput | 'delete' | null>(null)
  const capChoices = otherOffers.filter(offer => offer.capId)
  if (editingShared && !capChoices.some(offer => offer.capId === editingShared.capId)) capChoices.push(editingShared)
  const caps = [...new Map(capChoices.map(offer => [offer.capId, offer])).values()]
    .filter(offer => coversPeriod(offer, start, end))

  function coversPeriod(offer: Offer, from: string, to: string) {
    return !!from && !!to && (offer.capStartDate ?? offer.startDate) <= from && (offer.capEndDate ?? offer.endDate) >= to
  }

  function changeDates(from: string, to: string) {
    setStart(from)
    setEnd(to)
    if (shared && !capChoices.some(offer => offer.capId === shared && coversPeriod(offer, from, to))) setShared('')
  }

  function selectCap(value: string) {
    setShared(value)
    const cap = caps.find(offer => offer.capId === value)
    if (!cap) return
    setLimit(inputMoney(cap.capMinor))
    setOpening(inputMoney(cap.openingUsedMinor))
    setUnknown(cap.openingUsedMinor === null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || pending) return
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
    if (rateBps === null || rateBps > 10000 || (!editing && rateBps === 0) || !start || !end || start > end ||
        (limit.trim() && (capMinor === null || capMinor === 0)) ||
        (capMinor !== null && !unknown && openingUsedMinor === null)) {
      setError('Проверьте ставку, лимит и даты действия.')
      return
    }
    const input = {
      cardId: card.id, mccs: codes, rateBps, minimumPurchaseMinor, capMinor, openingUsedMinor, startDate: start, endDate: end,
      ...(shared ? { capId: shared } : {}),
    }
    setError('')
    if (editing) setPending(input)
    else void save(input)
  }

  async function save(input: OfferInput, historyMode?: HistoryMode) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await send<Offer>(editing ? '/offers/' + encodeURIComponent(editing.id) : '/offers',
        { ...input, ...(editing ? { historyMode, originalStartDate: editing.startDate, originalEndDate: editing.endDate } : {}) },
        editing ? 'PUT' : 'POST')
      onSave(saved)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось сохранить условия.')
    } finally { setBusy(false) }
  }

  async function deleteOffer() {
    if (!editing || busy) return
    setBusy(true)
    setError('')
    try {
      await remove('/offers/' + encodeURIComponent(editing.id))
      onDelete(editing.id)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Не удалось удалить категорию.')
    } finally { setBusy(false) }
  }

  function cancelDecision() {
    setPending(null)
    setError('')
  }

  return <form className="page" onSubmit={submit}>
    <Back onClick={onBack} disabled={busy}>К карте</Back>
    <h1 tabIndex={-1}>{editing ? 'Редактировать категорию' : 'Новая категория'}</h1>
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
        <input type="date" value={start} onChange={event => changeDates(event.target.value, end)} required/>
      </label>
      <label className="field">Конец периода
        <input type="date" value={end} onChange={event => changeDates(start, event.target.value)} required/>
      </label>
    </div>
    {!!caps.length && <label className="field">Как учитывать лимит
      <select value={shared} onChange={event => selectCap(event.target.value)}>
        <option value="">Отдельный лимит</option>
        {caps.map(offer => <option key={offer.id} value={offer.capId ?? ''}>
          {offer.id === editing?.id ? 'Текущий общий лимит'
            : `Общий с категорией «${categoryNames(offer.mccs).join(', ')}»`} · {money(offer.capMinor)}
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
    {error && !pending && <Message error>{error}</Message>}
    <div className="actions">
      <Button type="submit" variant="success" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить категорию'}</Button>
      {editing && <button type="button" className="text-button centered destructive-action" disabled={busy} onClick={() => {
        setError('')
        setPending('delete')
      }}>Удалить категорию</button>}
    </div>
    {editing && pending === 'delete' && <DecisionDialog title={`Удалить категорию «${categoryNames(editing.mccs).join(', ')}»?`}
      description="Категория исчезнет из новых расчётов. Записанные покупки и их кешбэк сохранятся в истории."
      busy={busy} error={error} onCancel={cancelDecision}>
      <Button className="danger" disabled={busy} onClick={deleteOffer}>{busy ? 'Удаляем…' : 'Удалить категорию'}</Button>
    </DecisionDialog>}
    {editing && pending && pending !== 'delete' && <DecisionDialog title="К каким покупкам применить изменения?"
      description={`Пересчёт затронет покупки за исходный период с ${dateLabel(editing.startDate)} по ${dateLabel(editing.endDate)} включительно. Если условия больше не подходят, кешбэк за такую покупку станет 0 ₽.`}
      busy={busy} error={error} onCancel={cancelDecision}>
      <Button disabled={busy} onClick={() => save(pending, 'future')}>Применять только к новым покупкам</Button>
      <Button variant="secondary" disabled={busy} onClick={() => save(pending, 'recalculate')}>Изменить предыдущие покупки</Button>
    </DecisionDialog>}
  </form>
}
