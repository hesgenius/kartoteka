export const cashbackCategories = [
  { id: 'supermarkets', name: 'Супермаркеты', mccs: ['5411'] },
  { id: 'restaurants', name: 'Кафе и рестораны', mccs: ['5812', '5814'] },
  { id: 'bakeries', name: 'Пекарни', mccs: ['5462'] },
  { id: 'other-food', name: 'Другие продуктовые магазины', mccs: ['5499'] },
]

const namesByCode = new Map(cashbackCategories.flatMap(({ mccs, name }) =>
  mccs.map(code => [code, name] as const),
))

export function categoryNames(codes: string[]): string[] {
  return [...new Set(codes.map(code => namesByCode.get(code) ?? `MCC ${code}`))]
}
