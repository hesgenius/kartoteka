import assert from 'node:assert/strict';
import test from 'node:test';
import { getMerchantSelection, listBranches, searchMerchants } from '../server/merchants/catalog.mjs';

test('search finds a chain by name and returns one match without addresses or codes', () => {
  assert.deepEqual(searchMerchants('  гОрОд   маркет  '), [
    { id: 'city-market', name: 'ГородМаркет', kind: 'chain' },
  ]);
  assert.deepEqual(searchMerchants('несуществующее название'), []);
  assert.ok(searchMerchants('').some(({ id }) => id === 'lavka'));
});

test('standalone shops show their address in search', () => {
  assert.deepEqual(searchMerchants('хлебная'), [
    { id: 'bakery', name: 'Хлебная', kind: 'store', address: 'ул. Полевая, 4' },
  ]);
});

test('branch lookup filters by address within the selected chain', () => {
  const branch = {
    id: 'field', merchantId: 'city-market', name: 'ГородМаркет', address: 'ул. Полевая, 12',
  };
  assert.deepEqual(listBranches('city-market', '  полевая 12 '), [branch]);
  assert.equal(listBranches('city-market').length, 3);
  assert.deepEqual(listBranches('family', 'полевая'), []);
  assert.deepEqual(listBranches('wrong-id'), []);
});

test('network lookup keeps reliable exact and possible codes at chain level', () => {
  assert.deepEqual(getMerchantSelection('lavka'), {
    merchantId: 'lavka', branchId: null, name: 'Лавка', codes: ['5411'], hasBranches: false,
  });
  assert.deepEqual(getMerchantSelection('city-market'), {
    merchantId: 'city-market', branchId: null, name: 'ГородМаркет', codes: ['5411', '5462'], hasBranches: true,
  });
  assert.deepEqual(getMerchantSelection('family').codes, ['5411', '5499']);
});

test('a known branch uses its own codes and an unresolved branch has no codes', () => {
  assert.deepEqual(getMerchantSelection('city-market', 'garden'), {
    merchantId: 'city-market', branchId: 'garden', name: 'ГородМаркет', address: 'ул. Садовая, 7',
    codes: ['5462'], hasBranches: true,
  });
  assert.deepEqual(getMerchantSelection('city-market', 'central').codes, []);
  assert.deepEqual(getMerchantSelection('family', 'family-south').codes, ['5499']);
});

test('unknown identifiers and branches from another chain are rejected', () => {
  assert.equal(getMerchantSelection('wrong-id'), null);
  assert.equal(getMerchantSelection('city-market', 'wrong-branch'), null);
  assert.equal(getMerchantSelection('city-market', 'family-south'), null);
  assert.equal(getMerchantSelection('lavka', 'garden'), null);
  assert.equal(getMerchantSelection('city-market', ''), null);
});

test('consumers cannot change the confirmed codes returned on later calls', () => {
  getMerchantSelection('family').codes.push('1234');
  assert.deepEqual(getMerchantSelection('family').codes, ['5411', '5499']);
});
