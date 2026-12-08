import React, { useEffect, useRef, useState } from 'react'
import { dateIso, dateLabel, inputMoney, minor, money, request, send } from './api'
import type { Card, Comparison, Offer, Purchase, Resolution, Selection } from './api'
import { CardDetails, CardForm, Cards, OfferForm } from './Cards'
import { Check, History, Pay, Results, Saved } from './Checkout'
import type { Draft, Payment } from './Checkout'
import Picker from './Picker'
import { Button, Icon, Message } from './ui'

type Top = 'check' | 'cards' | 'history'
type Screen = Top | 'picker' | 'results' | 'pay' | 'saved' | 'addCard' | 'editCard' | 'card' | 'offer'
const tabs = [
  { id: 'check', label: 'Проверка' },
  { id: 'cards', label: 'Карты' },
  { id: 'history', label: 'История' },
] as const
const fresh = (): Draft => ({ amount: '', date: dateIso(), merchant: null })
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос.'
function purchaseId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('check')
  const [tab, setTab] = useState<Top>('check')
  const [draft, setDraft] = useState(fresh)
  const [payment, setPayment] = useState<Payment | null>(null)
  const [saved, setSaved] = useState<Purchase | null>(null)
  const [result, setResult] = useState<Comparison | null>(null)
  const [pickerTarget, setPickerTarget] = useState<'check' | 'pay'>('check')
  const [forcedChoice, setForcedChoice] = useState<Resolution | undefined>()
  const [query, setQuery] = useState('')
  const [selectedCardId, setSelectedCardId] = useState<string>()
  const [previousOffer, setPreviousOffer] = useState<Offer>()
  const [editingOffer, setEditingOffer] = useState<Offer>()
  const [cards, setCards] = useState<Card[]>([])
  const [history, setHistory] = useState<Purchase[]>([])
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const [retry, setRetry] = useState(0)
  const [cardsState, setCardsState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'error'>('loading')
  const operation = useRef(0)
  const root = useRef<HTMLElement>(null)
  const viewingCards = screen === 'cards' || screen === 'card' || screen === 'addCard' || screen === 'editCard' || screen === 'offer'
  const selectedCard = cards.find(card => card.id === selectedCardId)

  useEffect(() => {
    root.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [screen])

  useEffect(() => {
    const controller = new AbortController()
    setCardsState('loading')
    request<Card[]>('/cards?date=' + encodeURIComponent(viewingCards ? dateIso() : draft.date || dateIso()),
      { signal: controller.signal })
      .then(items => { if (!controller.signal.aborted) { setCards(items); setCardsState('ready') } })
      .catch(() => { if (!controller.signal.aborted) setCardsState('error') })
    return () => controller.abort()
  }, [draft.date, retry, viewingCards])

  useEffect(() => {
    if (screen !== 'history') return
    const controller = new AbortController()
    setHistoryState('loading')
    request<Purchase[]>('/purchases', { signal: controller.signal })
      .then(items => { if (!controller.signal.aborted) { setHistory(items); setHistoryState('ready') } })
      .catch(() => { if (!controller.signal.aborted) setHistoryState('error') })
    return () => controller.abort()
  }, [screen, retry])

  function navigate(next: Screen) {
    operation.current += 1
    setBusy(false)
    setIssue('')
    setScreen(next)
  }

  function goTo(next: Top) {
    setTab(next)
    navigate(next)
  }

  function picker(target: 'check' | 'pay', forced?: Resolution) {
    setPickerTarget(target)
    setForcedChoice(forced)
    navigate('picker')
  }

  async function compare() {
    const amountMinor = minor(draft.amount)
    if (!draft.merchant || !amountMinor || !draft.date) return
    setScreen('results')
    setResult(null)
    setIssue('')
    setBusy(true)
    const version = ++operation.current
    try {
      const match = await send<Comparison>('/compare', {
        amountMinor, date: draft.date, merchantId: draft.merchant.merchantId, branchId: draft.merchant.branchId,
      })
      if (operation.current !== version) return
      if (match.status === 'resolved') setResult(match)
      else picker('check', match)
    } catch (error) {
      if (operation.current === version) setIssue(errorText(error))
    } finally {
      if (operation.current === version) setBusy(false)
    }
  }

  function beginPay() {
    setPayment({ ...draft, merchant: result?.merchant ?? draft.merchant, id: purchaseId(),
      cardId: result?.winnerIds?.[0] ?? (cards.length === 1 ? cards[0].id : ''), editing: false })
    navigate('pay')
  }

  function edit(purchase: Purchase) {
    setPayment({
      id: purchase.id, amount: inputMoney(purchase.amountMinor), date: purchase.date, cardId: purchase.cardId,
      merchant: { merchantId: purchase.merchantId, branchId: purchase.branchId, name: purchase.merchantName,
        address: purchase.address }, editing: true,
      originalCard: { id: purchase.cardId, name: purchase.cardName },
    })
    setTab('history')
    navigate('pay')
  }

  async function savePurchase() {
    if (!payment || !payment.merchant || !payment.cardId || !payment.date || busy) return
    const amountMinor = minor(payment.amount)
    if (!amountMinor) return
    setIssue('')
    setBusy(true)
    const version = ++operation.current
    try {
      const response = await send<Resolution & { purchase?: Purchase }>(
        payment.editing ? '/purchases/' + encodeURIComponent(payment.id) : '/purchases',
        { id: payment.id, amountMinor, cardId: payment.cardId, date: payment.date,
          merchantId: payment.merchant.merchantId, branchId: payment.merchant.branchId },
        payment.editing ? 'PUT' : 'POST',
      )
      if (operation.current !== version) return
      if (response.status !== 'resolved') {
        picker('pay', response)
        return
      }
      if (!response.purchase) throw new Error('В ответе сервера нет данных о покупке.')
      setSaved(response.purchase)
      if (!payment.editing) {
        setDraft(fresh())
        setQuery('')
      }
      setRetry(value => value + 1)
      if (payment.editing) setResult(null)
      navigate('saved')
    } catch (error) {
      if (operation.current === version) setIssue(errorText(error))
    } finally {
      if (operation.current === version) setBusy(false)
    }
  }

  function openCard(card: Card) {
    setSelectedCardId(card.id)
    navigate('card')
  }

  function saveTerms(offer: Offer) {
    setCards(previous => previous.map(card => {
      if (card.id !== selectedCardId) return card
      return { ...card, offers: card.offers.some(item => item.id === offer.id)
        ? card.offers.map(item => item.id === offer.id ? offer : item) : [...card.offers, offer] }
    }))
    setRetry(value => value + 1)
    navigate('card')
  }

  function deleteTerms(id: string) {
    setCards(previous => previous.map(card => card.id === selectedCardId
      ? { ...card, offers: card.offers.filter(offer => offer.id !== id) } : card))
    setRetry(value => value + 1)
    navigate('card')
  }

  function recordSelection(merchant: Selection) {
    if (pickerTarget === 'pay') {
      setPayment(previous => previous ? { ...previous, merchant } : null)
      navigate('pay')
    } else {
      setDraft(previous => ({ ...previous, merchant }))
      navigate('check')
    }
  }

  const searchDraft = pickerTarget === 'pay' && payment ? payment : draft
  const top = screen === 'check' || screen === 'cards' || screen === 'history'
  const overlay = (screen === 'pay' && !!payment && !payment.editing) || screen === 'saved'

  return <div className={'app' + (overlay ? ' app-overlay' : '')}>
    {(top || overlay) && <header className="brand">Картотека</header>}
    <main ref={root}>
      {screen === 'check' && <Check draft={draft} onChange={setDraft} onFind={() => picker('check')} onCompare={compare}/>}
      {screen === 'picker' && <Picker date={searchDraft.date || dateIso()} amountMinor={minor(searchDraft.amount) ?? undefined}
        query={query} onQuery={setQuery}
        cardId={pickerTarget === 'pay' ? payment?.cardId || undefined : undefined} onPick={recordSelection}
        purchaseId={pickerTarget === 'pay' && payment?.editing ? payment.id : undefined}
        force={forcedChoice} onBack={() => navigate(pickerTarget)}
        context={[minor(searchDraft.amount) ? money(minor(searchDraft.amount)) : '', dateLabel(searchDraft.date)]
          .filter(Boolean).join(' · ')}/>}
      {screen === 'results' && <Results draft={draft} result={result} cards={cards} issue={issue} busy={busy}
        onBack={() => goTo('check')} onRetry={compare} onPay={beginPay}/>}
      {screen === 'pay' && payment && <Pay draft={payment} change={setPayment} cards={cards} issue={issue} busy={busy}
        result={result} openPicker={() => picker('pay')} onBack={() => navigate(payment.editing ? 'history' : 'results')}
        onSave={savePurchase}/>}
      {screen === 'saved' && saved && <Saved purchase={saved} result={result} onEdit={() => edit(saved)}
        onHistory={() => goTo('history')} onCheck={() => { setDraft(fresh()); setQuery(''); goTo('check') }}/>}
      {screen === 'cards' && <>
        {cardsState === 'error' && <div>
          <Message error>Не удалось загрузить карты.</Message>
          <Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Повторить загрузку</Button>
        </div>}
        {cardsState === 'loading' && <p role="status" className="subtle">Загружаем карты…</p>}
        {cardsState === 'ready' && <Cards items={cards} onAdd={() => navigate('addCard')} onOpen={openCard}/>}
      </>}
      {screen === 'addCard' && <CardForm onBack={() => goTo('cards')} onSave={card => {
        setCards(previous => [...previous, card])
        openCard(card)
      }}/>}
      {screen === 'editCard' && selectedCard && <CardForm card={selectedCard} onBack={() => navigate('card')}
        onSave={savedCard => {
          setCards(previous => previous.map(card => card.id === savedCard.id ? { ...card, name: savedCard.name } : card))
          setRetry(value => value + 1)
          navigate('card')
        }}/>}
      {screen === 'card' && selectedCard && <CardDetails card={selectedCard} today={dateIso()} onBack={() => goTo('cards')}
        onAdd={previous => { setPreviousOffer(previous); setEditingOffer(undefined); navigate('offer') }}
        onEdit={() => navigate('editCard')}
        onEditOffer={offer => { setPreviousOffer(undefined); setEditingOffer(offer); navigate('offer') }}
        onDelete={id => {
          setCards(previous => previous.filter(card => card.id !== id))
          setSelectedCardId(undefined)
          setRetry(value => value + 1)
          goTo('cards')
        }}/>}
      {screen === 'offer' && selectedCard && <OfferForm card={selectedCard} previous={previousOffer} editing={editingOffer}
        onBack={() => navigate('card')} onSave={saveTerms} onDelete={deleteTerms}/>}
      {screen === 'history' && <>
        {historyState === 'loading' && <p role="status" className="subtle">Загружаем историю…</p>}
        {historyState === 'error' && <div>
          <Message error>Не удалось загрузить историю.</Message>
          <Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Повторить загрузку</Button>
        </div>}
        {historyState === 'ready' && <History purchases={history} onEdit={edit}/>}
      </>}
      {top && <nav className="dock" aria-label="Разделы приложения">
        {tabs.map(item => <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined}
          onClick={() => goTo(item.id)}><Icon name={item.id}/>{item.label}</button>)}
      </nav>}
    </main>
  </div>
}
