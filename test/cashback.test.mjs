import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCashbackService } from '../server/cashback/service.mjs';

const january = '2026-01-15';
const february = '2026-02-15';
const grocery = ['5411'];
const quote = (amountMinor = 50_000, date = january, codes = grocery) => ({ amountMinor, date, codes });

function withService(t) {
  const service = createCashbackService(':memory:');
  t.after(() => service.close());
  return service;
}

function offer(service, card, overrides = {}) {
  return service.createOffer({
    cardId: card.id, rateBps: 500, mccs: grocery,
    startDate: '2026-01-01', endDate: '2026-01-31',
    capMinor: null, openingUsedMinor: null, ...overrides,
  });
}

function purchase(card, id = 'receipt', overrides = {}) {
  return {
    id, ...quote(), cardId: card.id, merchantId: 'market', branchId: null,
    merchantName: 'Маркет', ...overrides,
  };
}

test('renames and archives a card without rewriting the purchase ledger', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Старая' });
  offer(service, card);
  const receipt = purchase(card, 'archived-card');
  assert.equal(service.savePurchase(receipt).cashbackMinor, 2500);
  assert.equal(service.renameCard(card.id, { name: 'Новая' }).name, 'Новая');
  assert.equal(service.getPurchase(receipt.id).cardName, 'Новая');
  service.deleteCard(card.id);
  assert.deepEqual(service.listCards(january), []);
  assert.deepEqual(service.compare(quote()).options, []);
  assert.equal(service.getPurchase(receipt.id).cashbackMinor, 2500);
  assert.throws(() => service.savePurchase({ ...receipt, id: 'new-on-archive' }), { statusCode: 404 });
  assert.equal(service.savePurchase({ ...receipt, edit: true, amountMinor: 40_000 }).cashbackMinor, 2000);
});

test('changes future purchases while preserving historical awards and usage of the same cap', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Категории' });
  const first = offer(service, card, { capMinor: 4000, openingUsedMinor: 0 });
  offer(service, card, { mccs: ['5499'], capId: first.capId });
  const receipt = purchase(card, 'before-new-rate');
  assert.equal(service.savePurchase(receipt).cashbackMinor, 2500);
  const updated = service.updateOffer(first.id, { ...first, rateBps: 1000, historyMode: 'future' });
  assert.equal(updated.id, first.id);
  assert.equal(updated.capId, first.capId);
  assert.equal(service.getPurchase(receipt.id).cashbackMinor, 2500);
  assert.equal(service.compare(quote()).options[0].cashbackMinor, 1500);
  const second = purchase(card, 'after-new-rate', { date: '2026-01-10' });
  assert.equal(service.compare(quote(second.amountMinor, second.date)).options[0].cashbackMinor, 1500);
  assert.equal(service.savePurchase(second).cashbackMinor, 1500);
  service.deleteOffer(updated.id);
  assert.equal(service.getPurchase(second.id).cashbackMinor, 1500);
  assert.deepEqual(service.compare(quote()).options, []);
  assert.equal(service.compare(quote(50_000, january, ['5499'])).options[0].cashbackMinor, 0);
});

test('updates previous purchases only in the original period, recording zero when no rule matches', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Два месяца' });
  offer(service, card, { startDate: '2025-12-01', endDate: '2025-12-31' });
  const januaryOffer = offer(service, card, { capMinor: 5000, openingUsedMinor: 0 });
  const prior = purchase(card, 'prior', { date: '2025-12-15' });
  const current = purchase(card, 'current');
  assert.equal(service.savePurchase(prior).cashbackMinor, 2500);
  assert.equal(service.savePurchase(current).cashbackMinor, 2500);
  service.updateOffer(januaryOffer.id, { ...januaryOffer, rateBps: 600, historyMode: 'future' });
  assert.equal(service.getPurchase(current.id).cashbackMinor, 2500);
  const correction = { ...januaryOffer, capId: null, mccs: ['5812'], historyMode: 'recalculate',
    startDate: '2025-12-01', originalStartDate: januaryOffer.startDate, originalEndDate: januaryOffer.endDate };
  service.updateOffer(januaryOffer.id, correction);
  assert.equal(service.getPurchase(prior.id).cashbackMinor, 2500);
  assert.equal(service.getPurchase(current.id).cashbackMinor, 0);
  assert.equal(service.listCards(january)[0].offers.find(({ id }) => id === januaryOffer.id).remainingMinor, 5000);
  assert.throws(() => service.updateOffer(januaryOffer.id, correction), { statusCode: 409 });
});

test('applies the minimum purchase including the boundary and recalculates edits', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Карта с порогом' });
  const category = offer(service, card, { minimumPurchaseMinor: 10_050, capMinor: 1_000, openingUsedMinor: 0 });
  assert.equal(category.minimumPurchaseMinor, 10_050);
  assert.throws(() => offer(service, card, { minimumPurchaseMinor: -1 }), { statusCode: 400 });
  assert.throws(() => offer(service, card, { minimumPurchaseMinor: 1.5 }), { statusCode: 400 });

  assert.deepEqual(service.compare(quote(10_049)).options, []);
  assert.equal(service.compare(quote(10_050)).options[0].cashbackMinor, 503);
  assert.equal(service.equivalentCodes({ ...quote(10_049, january, ['5411', '5499']), cardId: card.id }), true);
  assert.equal(service.equivalentCodes({ ...quote(10_050, january, ['5411', '5499']), cardId: card.id }), false);

  const receipt = purchase(card, 'with-minimum', { amountMinor: 10_050 });
  assert.equal(service.savePurchase(receipt).cashbackMinor, 503);
  assert.equal(service.listCards(january)[0].offers[0].remainingMinor, 497);
  assert.equal(service.savePurchase({ ...receipt, amountMinor: 10_049, edit: true }).cashbackMinor, 0);
  assert.equal(service.listCards(january)[0].offers[0].remainingMinor, 1000);
});

test('opens a pre-threshold database and defaults both existing and new categories to zero', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kartoteka-legacy-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const database = join(directory, 'legacy.sqlite');
  const initial = createCashbackService(database);
  const card = initial.createCard({ name: 'Существующая карта' });
  const category = offer(initial, card);
  const receipt = initial.savePurchase(purchase(card));
  initial.close();

  const legacy = new DatabaseSync(database);
  try {
    if (legacy.prepare('PRAGMA table_info(cashback_offers)').all().some(({ name }) => name === 'minimum_purchase_minor')) {
      legacy.exec('ALTER TABLE cashback_offers DROP COLUMN minimum_purchase_minor');
    }
  } finally { legacy.close(); }

  const service = createCashbackService(database);
  try {
    assert.equal(service.listCards(january)[0].offers[0].id, category.id);
    assert.equal(service.listCards(january)[0].offers[0].minimumPurchaseMinor, 0);
    assert.deepEqual(service.getPurchase(receipt.id), receipt);
    assert.equal(offer(service, card, { mccs: ['5812'] }).minimumPurchaseMinor, 0);
  } finally { service.close(); }
});

test('ranks actual capped award, detects ties, and distinguishes no applicable offer', (t) => {
  const service = withService(t);
  const a = service.createCard({ name: 'Карта А' });
  const b = service.createCard({ name: 'Карта Б' });
  const capped = offer(service, a, { capMinor: 10_000, openingUsedMinor: 9_000 });
  offer(service, b, { rateBps: 300 });

  const result = service.compare(quote());
  assert.deepEqual(result.winnerIds, [b.id]);
  assert.deepEqual(
    result.options.map(({ cardId, cashbackMinor, uncappedMinor, remainingMinor, rateBps }) =>
      ({ cardId, cashbackMinor, uncappedMinor, remainingMinor, rateBps })),
    [
      { cardId: b.id, cashbackMinor: 1500, uncappedMinor: 1500, remainingMinor: null, rateBps: 300 },
      { cardId: a.id, cashbackMinor: 1000, uncappedMinor: 2500, remainingMinor: 1000, rateBps: 500 },
    ],
  );
  assert.equal(service.listCards(january).find((card) => card.id === a.id).offers[0].remainingMinor, 1000);
  assert.equal(capped.remainingMinor, 1000);
  const c = service.createCard({ name: 'Карта В' });
  offer(service, c, { rateBps: 300 });
  assert.deepEqual(new Set(service.compare(quote()).winnerIds), new Set([b.id, c.id]));
  assert.deepEqual(service.compare(quote(50_000, january, ['5462'])).options, []);
});

test('records once, applies the actual card and amount, and corrects original usage', (t) => {
  const service = withService(t);
  const a = service.createCard({ name: 'Карта А' });
  const b = service.createCard({ name: 'Карта Б' });
  offer(service, a, { capMinor: 1_000, openingUsedMinor: 0 });
  offer(service, b, { rateBps: 300, capMinor: 3_000, openingUsedMinor: 0 });
  const actual = purchase(a, 'same-id', { amountMinor: 40_000 });
  assert.equal(service.savePurchase(actual).cashbackMinor, 1000);
  assert.equal(service.savePurchase(actual).cashbackMinor, 1000);
  assert.throws(() => service.savePurchase({ ...actual, amountMinor: 1 }), { statusCode: 409 });

  const exhausted = service.compare(quote()).options.find((entry) => entry.cardId === a.id);
  assert.equal(exhausted.cashbackMinor, 0);
  assert.equal(exhausted.remainingMinor, 0);
  const corrected = service.savePurchase({ ...actual, cardId: b.id, edit: true });
  assert.equal(corrected.cashbackMinor, 1200);
  assert.deepEqual(service.listPurchases(), [corrected]);
  assert.deepEqual(service.getPurchase('same-id'), corrected);
  assert.equal(service.listCards(january).find((card) => card.id === a.id).offers[0].remainingMinor, 1000);
  assert.equal(service.listCards(january).find((card) => card.id === b.id).offers[0].remainingMinor, 1800);
  assert.throws(() => service.savePurchase({ ...actual, id: 'missing', edit: true }), { statusCode: 404 });
});

test('shared cap spans eligible offers, while expiry and refresh use separate periods', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Повседневная' });
  const first = offer(service, card, { capMinor: 1000, openingUsedMinor: 0 });
  offer(service, card, { mccs: ['5499'], capId: first.capId });
  service.savePurchase(purchase(card, 'shared-1', { amountMinor: 16_000 }));
  assert.equal(service.compare(quote(16_000, january, ['5499'])).options[0].cashbackMinor, 200);
  assert.deepEqual(service.compare(quote(16_000, february)).incompleteCardIds, [card.id]);

  offer(service, card, { startDate: '2026-02-01', endDate: '2026-02-28', capMinor: 1000, openingUsedMinor: 0 });
  assert.equal(service.compare(quote(16_000, february)).options[0].cashbackMinor, 800);
  assert.deepEqual(service.compare(quote(16_000, february)).incompleteCardIds, []);
});

test('prefers an uncapped offer on ties, rounds half a kopeck up and distinguishes unknown usage', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Карточка' });
  offer(service, card, { capMinor: 100, openingUsedMinor: 0 });
  offer(service, card, { rateBps: 500 });
  assert.equal(service.savePurchase(purchase(card, 'tie', { amountMinor: 10 })).cashbackMinor, 1);
  assert.equal(service.listCards(january)[0].offers.find((entry) => entry.capId).remainingMinor, 100);

  const unknown = service.createCard({ name: 'Стартовый расход неизвестен' });
  offer(service, unknown, { rateBps: 700, capMinor: 10_000, openingUsedMinor: null });
  const result = service.compare(quote());
  assert.deepEqual(result.winnerIds, [card.id]);
  assert.deepEqual(result.incompleteCardIds, [unknown.id]);
  assert.equal(result.options.find((entry) => entry.cardId === unknown.id).cashbackMinor, null);
  assert.equal(service.savePurchase(purchase(unknown, 'unknown')).cashbackMinor, null);
});

test('requires identical applicable offers across possible MCCs and retains the resolution', (t) => {
  const service = withService(t);
  const a = service.createCard({ name: 'Карта А' });
  const b = service.createCard({ name: 'Карта Б' });
  const codes = ['5411', '5499'];
  const cap = offer(service, a, { mccs: codes, capMinor: 1000, openingUsedMinor: 0 });
  assert.equal(service.equivalentCodes({ date: january, codes }), true);
  assert.deepEqual(service.savePurchase(purchase(a, 'chain', { codes })).codes, codes);

  const split = offer(service, b, { capMinor: 1000, openingUsedMinor: 0 });
  offer(service, b, { mccs: ['5499'], capId: split.capId });
  assert.equal(service.equivalentCodes({ date: january, codes }), false);
  assert.equal(service.equivalentCodes({ date: january, codes, cardId: a.id }), true);
  assert.throws(() => service.savePurchase(purchase(b, 'ambiguous', { codes })), { statusCode: 409 });
  assert.ok(cap.capId);
});

test('replays by date then first save order, including edits and reopening SQLite', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kartoteka-cashback-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'cashback.sqlite');
  let service = createCashbackService(dbPath);
  const card = service.createCard({ name: 'Покупки' });
  offer(service, card, { capMinor: 1000, openingUsedMinor: 0 });
  service.savePurchase(purchase(card, 'z-first', { amountMinor: 16_000 }));
  service.savePurchase(purchase(card, 'a-second', { amountMinor: 16_000 }));
  assert.equal(service.getPurchase('a-second').cashbackMinor, 200);
  const earlier = service.savePurchase(purchase(card, 'a-second', { date: '2026-01-14', amountMinor: 16_000, edit: true }));
  assert.equal(earlier.cashbackMinor, 800);
  assert.equal(service.getPurchase('z-first').cashbackMinor, 200);
  service.close();

  service = createCashbackService(dbPath);
  try {
    assert.equal(service.listCards(january)[0].offers[0].remainingMinor, 0);
    assert.deepEqual(service.listPurchases().map((entry) => entry.id).sort(), ['a-second', 'z-first']);
    assert.equal(service.getPurchase('a-second').cashbackMinor, 800);
  } finally {
    service.close();
  }
});

test('validates references, date boundaries and offer inputs without partially creating caps', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Карта' });
  const other = service.createCard({ name: 'Другая' });
  assert.throws(() => service.createCard({ name: ' ' }), { statusCode: 400 });
  assert.throws(() => offer(service, card, { endDate: '2026-02-30' }), { statusCode: 400 });
  assert.throws(() => offer(service, card, { mccs: ['54'] }), { statusCode: 400 });
  assert.throws(() => offer(service, card, { capMinor: 100, openingUsedMinor: 101 }), { statusCode: 400 });
  const capped = offer(service, card, { capMinor: 1000, openingUsedMinor: 0 });
  assert.throws(() => offer(service, other, { capId: capped.capId }), { statusCode: 400 });
  assert.throws(() => offer(service, card, { endDate: '2026-02-01', capId: capped.capId }), { statusCode: 400 });
  assert.equal(service.compare(quote(50_000, '2026-01-01')).options[0].cashbackMinor, 1000);
  assert.equal(service.compare(quote(50_000, '2026-01-31')).options[0].cashbackMinor, 1000);
});


test('limits uncertainty to estimates that could change the winner', (t) => {
  const service = withService(t);
  const a = service.createCard({ name: 'Победитель' });
  const b = service.createCard({ name: 'Неизвестный остаток' });
  offer(service, a);
  offer(service, b, { capMinor: 100, openingUsedMinor: null });
  const result = service.compare(quote());
  assert.deepEqual(result.winnerIds, [a.id]);
  assert.deepEqual(result.incompleteCardIds, []);
  assert.equal(result.options.find((entry) => entry.cardId === b.id).cashbackMinor, null);
});

test('withholds uncertain historical allocation until the MCC is corrected', (t) => {
  const service = withService(t);
  const card = service.createCard({ name: 'Повседневная' });
  const order = purchase(card, 'chain', { codes: ['5411', '5499'] });
  service.savePurchase(order);
  const first = offer(service, card, { capMinor: 3000, openingUsedMinor: 0 });
  assert.equal(service.getPurchase('chain').cashbackMinor, null);
  assert.equal(service.listCards(january)[0].offers[0].remainingMinor, null);
  assert.equal(service.compare(quote()).options[0].cashbackMinor, null);

  service.savePurchase({ ...order, codes: ['5411'], branchId: 'branch', edit: true });
  assert.equal(service.getPurchase('chain').cashbackMinor, 2500);
  assert.equal(service.listCards(january)[0].offers.find((entry) => entry.id === first.id).remainingMinor, 500);
});
