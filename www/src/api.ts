/// <reference types="vite/client" />

export type Merchant = { id: string; name: string; kind: string; address?: string }
export type Branch = { id: string; merchantId: string; name: string; address: string }
export type Selection = { merchantId: string; branchId?: string | null; name: string; address?: string }
export type Offer = {
  id: string
  rateBps: number
  minimumPurchaseMinor: number
  mccs: string[]
  startDate: string
  endDate: string
  capMinor: number | null
  openingUsedMinor: number | null
  remainingMinor: number | null
  capId?: string | null
  sharedCap?: boolean
  capStartDate?: string | null
  capEndDate?: string | null
}
export type Card = { id: string; name: string; offers: Offer[] }
export type Option = {
  cardId: string
  cardName: string
  cashbackMinor: number | null
  uncappedMinor: number | null
  remainingMinor: number | null
  rateBps: number
}
export type Purchase = {
  id: string
  amountMinor: number
  date: string
  cardId: string
  cardName: string
  merchantId: string
  branchId?: string | null
  merchantName: string
  address?: string
  codes: string[]
  cashbackMinor: number | null
}
export type Resolution = {
  status: 'resolved' | 'branch_required' | 'unknown'
  merchant: Selection
}
export type Comparison = Resolution & {
  options?: Option[]
  winnerIds?: string[]
  incompleteCardIds?: string[]
}

const base = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/$/, '')

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(base + path, options).catch(error => {
    if (options.signal?.aborted) throw error
    throw new Error('Не удалось связаться с сервером. Проверьте подключение и повторите попытку.')
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.message === 'string' ? body.message : 'Не удалось выполнить запрос. Повторите попытку.')
  }
  return response.json()
}

export const send = <T>(path: string, body: unknown, method = 'POST') =>
  request<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const remove = (path: string) => request<{ id: string }>(path, { method: 'DELETE' })

export function dateIso(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return [year, month, day].join('-')
}

export function minor(value: string): number | null {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return null
  const [whole, fraction = ''] = normalized.split('.')
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(result) ? result : null
}

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0 })
export const money = (value: number | null) => value === null ? 'Неизвестно' : rubles.format(value / 100)
export const inputMoney = (value: number | null) => value === null ? '' : String(value / 100).replace('.', ',')
export const dateLabel = (value: string) => value
  ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'))
  : ''
export const selectedName = (merchant: Selection) => [merchant.name, merchant.address].filter(Boolean).join(' · ')
