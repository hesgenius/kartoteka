const merchants = [
  { id: 'lavka', name: 'Лавка', kind: 'chain', codes: ['5411'] },
  {
    id: 'city-market',
    name: 'ГородМаркет',
    kind: 'chain',
    codes: ['5411', '5462'],
    branches: [
      { id: 'field', address: 'ул. Полевая, 12', codes: ['5411'] },
      { id: 'garden', address: 'ул. Садовая, 7', codes: ['5462'] },
      { id: 'central', address: 'ул. Центральная, 2', codes: [] },
    ],
  },
  { id: 'bakery', name: 'Хлебная', kind: 'store', address: 'ул. Полевая, 4', codes: ['5462'] },
  { id: 'corner-cafe', name: 'Кафе Уголок', kind: 'store', codes: ['5812'] },
  {
    id: 'family',
    name: 'Семейный',
    kind: 'chain',
    codes: ['5411', '5499'],
    branches: [
      { id: 'family-north', address: 'ул. Северная, 8', codes: ['5411'] },
      { id: 'family-south', address: 'ул. Южная, 6', codes: ['5499'] },
    ],
  },
];

const byId = new Map(merchants.map((merchant) => [merchant.id, merchant]));

function normalize(value) {
  return value.toLocaleLowerCase('ru').replaceAll('ё', 'е');
}

function matches(query, value) {
  const tokens = normalize(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  const text = normalize(value);
  return tokens.every((token) => text.includes(token));
}

export function searchMerchants(query = '') {
  return merchants
    .filter(({ name }) => matches(query, name))
    .map(({ codes, branches, ...merchant }) => merchant);
}

export function listBranches(merchantId, query = '') {
  const merchant = byId.get(merchantId);
  return (merchant?.branches ?? [])
    .filter(({ address }) => matches(query, address))
    .map(({ id, address }) => ({ id, merchantId, name: merchant.name, address }));
}

export function getMerchantSelection(merchantId, branchId = null) {
  const merchant = byId.get(merchantId);
  if (!merchant) return null;

  const location = branchId === null
    ? merchant
    : merchant.branches?.find(({ id }) => id === branchId);
  if (!location) return null;

  return {
    merchantId,
    branchId,
    name: merchant.name,
    ...(location.address === undefined ? {} : { address: location.address }),
    codes: [...location.codes],
    hasBranches: Boolean(merchant.branches?.length),
  };
}
