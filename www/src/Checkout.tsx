import React from 'react'
import type { FormEvent } from 'react'
import { dateLabel, minor, money, selectedName } from './api'
import type { Card, Comparison, Option, Purchase, Selection } from './api'
import { categoryNames } from './categories'
import { Back, Button, Choice, Icon, Message, Row } from './ui'

export type Draft = { amount: string; date: string; merchant: Selection | null }
export type Payment = Draft & { id: string; cardId: string; editing: boolean; originalCard?: Pick<Card, 'id' | 'name'> }

function amountInput(value: string, change: (amount: string) => void) {
  if (!/^\d*(?:[.,]\d{0,2})?$/.test(value)) return
  change(value.replace(/^[.,]/, '0,').replace('.', ','))
}

function purchaseCategory(codes: string[]) {
  const names = categoryNames(codes)
  if (names.length > 1) return 'Возможные категории: ' + names.join(', ')
  return names[0] ?? 'Категория неизвестна'
}

export function Check({ draft, onChange, onFind, onCompare }: {
  draft: Draft; onChange: (draft: Draft) => void; onFind: () => void; onCompare: () => void
}) {
  const valid = !!draft.date && (minor(draft.amount) ?? 0) > 0 && !!draft.merchant
  return <section className="page">
    <h1 tabIndex={-1}>Проверить покупку</h1>
    <p className="subtle">Сравните кешбэк по своим картам.</p>
    <label className="amount-label">Сумма покупки
      <span className="amount-field">
        <input aria-label="Сумма покупки, ₽" aria-describedby="amount-hint"
          value={draft.amount} inputMode="decimal" placeholder="0,00"
          onChange={event => amountInput(event.target.value, amount => onChange({ ...draft, amount }))}/>
        <b aria-hidden="true">₽</b>
      </span>
    </label>
    <p id="amount-hint" className="amount-hint">До двух знаков после запятой</p>
    <div className="surface divided">
      <Choice title={draft.merchant ? selectedName(draft.merchant) : 'Выбрать магазин'} detail="Магазин" onClick={onFind}/>
      <label className="date-field">Дата покупки
        <input type="date" value={draft.date} onChange={event => onChange({ ...draft, date: event.target.value })}/>
      </label>
    </div>
    <p className="brand-note">Адрес нужен, если условия отличаются</p>
    <div className="actions"><Button disabled={!valid} onClick={onCompare}>Сравнить карты</Button></div>
  </section>
}

function optionDetail(option: Option) {
  const rate = option.rateBps / 100 + '%'
  if (option.cashbackMinor === null) return rate + ' · остаток лимита неизвестен'
  if (option.remainingMinor === 0) return rate + ' · лимит исчерпан'
  if (option.uncappedMinor !== null && option.cashbackMinor < option.uncappedMinor) {
    return rate + ' · лимит снизил ' + money(option.uncappedMinor) + ' до ' + money(option.cashbackMinor)
  }
  return rate + (option.remainingMinor === null ? ' · без лимита' : ' · лимита хватает')
}

export function Recommendation({ result }: { result: Comparison }) {
  const winners = (result.options ?? []).filter(option => result.winnerIds?.includes(option.cardId))
  if (!winners.length || !winners[0].cashbackMinor) return null
  return <div className="recommend">
    <div className="recommend-top"><strong>{winners.map(item => item.cardName).join(' и ')}</strong>
      {winners.length === 1 && <span>{winners[0].rateBps / 100}%</span>}
    </div>
    <div className="recommend-amount"><strong>{money(winners[0].cashbackMinor)}</strong><span>кешбэк</span></div>
  </div>
}

export function Results({ draft, result, cards, issue, busy, onBack, onRetry, onPay }: {
  draft: Draft; result: Comparison | null; cards: Card[]; issue: string; busy: boolean
  onBack: () => void; onRetry: () => void; onPay: () => void
}) {
  const options = result?.options ?? []
  const winners = options.filter(option => result?.winnerIds?.includes(option.cardId) && (option.cashbackMinor ?? 0) > 0)
  const incomplete = result?.incompleteCardIds ?? []
  const names = incomplete.map(id => cards.find(card => card.id === id)?.name ??
    options.find(option => option.cardId === id)?.cardName).filter(Boolean).join(', ')
  let heading = 'Чем платить'
  if (busy) heading = 'Сравниваем карты'
  else if (issue) heading = 'Сбой расчёта'
  else if (winners.length > 1) heading = 'Одинаковый кешбэк'
  else if (!options.length && !incomplete.length) heading = 'Нет совпадения'
  else if (!winners.length && options.length && !incomplete.length) heading = 'Кешбэк — 0 ₽'

  return <section className="page">
    <Back onClick={onBack}>К проверке</Back>
    <h1 tabIndex={-1}>{heading}</h1>
    <p className="subtle">{draft.merchant && selectedName(draft.merchant)}<br/>
      {money(minor(draft.amount))} · {dateLabel(draft.date)}</p>
    {busy && <div className="skeleton" role="status" aria-label="Сравниваем карты"><i/><i/><i/></div>}
    {issue && <Message error>{issue} Сумма, магазин и дата сохранены.</Message>}
    {result && !busy && <>
      <Recommendation result={result}/>
      {!!options.length && <div className="ranking"><h2>По вашим картам</h2>
        {options.map(option => <Row key={option.cardId} title={option.cardName}
          detail={optionDetail(option)} value={money(option.cashbackMinor)}/>)}
      </div>}
      {!options.length && !incomplete.length && <div className="surface"><p>По действующим условиям кешбэк не найден.</p></div>}
      {!!incomplete.length && <Message>
        Результат по доступным условиям. Проверьте предложения и остатки лимитов{names ? ': ' + names : ''}.
      </Message>}
    </>}
    <div className="actions">
      {busy && <Button disabled>Сравниваем…</Button>}
      {issue && <Button onClick={onRetry}>Повторить расчёт</Button>}
      {result && <Button disabled={!cards.length} onClick={onPay}>Записать покупку</Button>}
      {result && !cards.length && <p className="subtle">Добавьте карту в разделе «Карты».</p>}
    </div>
  </section>
}

export function Pay({ draft, change, cards, busy, issue, result, openPicker, onBack, onSave }: {
  draft: Payment; change: (draft: Payment) => void; cards: Card[]; busy: boolean; issue: string
  result: Comparison | null; openPicker: () => void; onBack: () => void; onSave: () => void
}) {
  function submit(event: FormEvent) {
    event.preventDefault()
    onSave()
  }
  const sheet = !draft.editing
  const valid = !!draft.merchant && !!draft.cardId && !!draft.date && (minor(draft.amount) ?? 0) > 0
  const originalCard = draft.originalCard
  const archivedCard = originalCard && !cards.some(card => card.id === originalCard.id) ? originalCard : undefined
  return <section className={'page ' + (sheet ? 'overlay' : '')}>
    {sheet ? <div className="overlay-context" aria-hidden="true">
      <h2>Чем платить</h2>
      {result && <Recommendation result={result}/>}
    </div> : <Back onClick={onBack}>К истории</Back>}
    <form className={sheet ? 'sheet' : 'payment-form'} onSubmit={submit}>
      <h1 tabIndex={-1}>{draft.editing ? 'Исправить покупку' : 'Записать покупку'}</h1>
      <p className="subtle">{draft.editing ? 'После сохранения пересчитаем связанные лимиты.' : 'Проверьте фактическую оплату.'}</p>
      <div className={sheet ? 'pair' : 'form-stack'}>
        <label className="field">Фактическая сумма, ₽
          <input value={draft.amount} inputMode="decimal" placeholder="0,00" required
            onChange={event => amountInput(event.target.value, amount => change({ ...draft, amount }))}/>
        </label>
        <label className="field">Карта оплаты
          <select value={draft.cardId} onChange={event => change({ ...draft, cardId: event.target.value })} required>
            <option value="" disabled>Выбрать</option>
            {archivedCard && <option value={archivedCard.id}>{archivedCard.name} (удалена)</option>}
            {cards.map(card => <option value={card.id} key={card.id}>{card.name}</option>)}
          </select>
        </label>
        <button className="field field-button" onClick={openPicker} type="button">Магазин
          <strong>{draft.merchant ? selectedName(draft.merchant) : 'Выбрать магазин'}</strong>
        </button>
        <label className="field">Дата
          <input type="date" value={draft.date} onChange={event => change({ ...draft, date: event.target.value })} required/>
        </label>
      </div>
      {issue && <Message error>{issue}</Message>}
      <div className="actions">
        <Button type="submit" variant="success" disabled={busy || !valid}>
          {busy ? 'Сохраняем…' : draft.editing ? 'Сохранить изменения' : 'Сохранить покупку'}
        </Button>
        {sheet && <Button variant="secondary" onClick={onBack}>Назад к расчёту</Button>}
      </div>
    </form>
  </section>
}

export function Saved({ purchase, result, onCheck, onHistory, onEdit }: {
  purchase: Purchase; result: Comparison | null; onCheck: () => void; onHistory: () => void; onEdit: () => void
}) {
  return <section className="page overlay">
    <div className="overlay-context" aria-hidden="true">
      <h2>Чем платить</h2>
      {result && <Recommendation result={result}/>}
    </div>
    <div className="sheet">
      <h1 tabIndex={-1} className="success-title"><Icon name="receipt"/>Покупка записана</h1>
      <Row title={purchase.cardName} detail={purchase.merchantName} value={money(purchase.amountMinor)}/>
      <Row title="Кешбэк" detail={purchaseCategory(purchase.codes)} value={money(purchase.cashbackMinor)}/>
      <div className="actions">
        <Button onClick={onCheck}>Новая проверка</Button>
        <Button variant="secondary" onClick={onHistory}>Открыть историю</Button>
        <button type="button" className="text-button centered" onClick={onEdit}>Исправить покупку</button>
      </div>
    </div>
  </section>
}

export function History({ purchases, onEdit }: { purchases: Purchase[]; onEdit: (purchase: Purchase) => void }) {
  const groups = new Map<string, Purchase[]>()
  for (const purchase of [...purchases].sort((a, b) => b.date.localeCompare(a.date))) {
    groups.set(purchase.date, [...(groups.get(purchase.date) ?? []), purchase])
  }
  return <section className="page"><h1 tabIndex={-1}>История</h1>
    {!groups.size && <div className="surface"><p>Пока нет покупок. Запишите первую после проверки.</p></div>}
    {[...groups].map(([day, items]) => <div key={day} className="history-group">
      <h2>{dateLabel(day)}</h2>
      {items.map(purchase => <Choice key={purchase.id} title={purchase.cardName}
        detail={[purchase.merchantName, purchaseCategory(purchase.codes),
          purchase.cashbackMinor === null ? 'Кешбэк неизвестен' : 'Кешбэк ' + money(purchase.cashbackMinor)].join(' · ')}
        action={money(purchase.amountMinor)} onClick={() => onEdit(purchase)}/>)}
    </div>)}
  </section>
}
