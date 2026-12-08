import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createKartotekaServer } from '../server/index.mjs';

test('checkout, logging, editing, offer rollover and restart through the API', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'kartoteka-test-'));
  const database = join(directory, 'test.sqlite');
  let server;
  let api;

  async function start() {
    server = createKartotekaServer({ database });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    api = `http://127.0.0.1:${server.address().port}/api`;
  }

  async function stop() {
    if (!server?.listening) return;
    const closed = once(server, 'close');
    server.close();
    await closed;
  }

  async function request(url, data, method = data ? 'POST' : 'GET') {
    const response = await fetch(api + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
    });
    const body = await response.json();
    assert.ok(response.ok, JSON.stringify(body));
    return body;
  }

  context.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  await start();

  const a = await request('/cards', { name: 'Карта А' });
  const b = await request('/cards', { name: 'Карта Б' });
  const period = { mccs: ['5411', '5499'], startDate: '2026-12-01', endDate: '2026-12-31' };
  await request('/offers', { ...period, cardId: a.id, rateBps: 500, capMinor: 10000, openingUsedMinor: 9000 });
  const decemberOffer = await request('/offers', { ...period, cardId: b.id, rateBps: 300, capMinor: null, openingUsedMinor: null });

  const search = await request(`/merchants?q=${encodeURIComponent('Лавка')}`);
  assert.equal(search[0].id, 'lavka');
  assert.equal((await request('/merchants?q=no-such-merchant')).length, 0);
  const checkout = { amountMinor: 50000, date: '2026-12-07', merchantId: 'lavka' };

  const comparison = await request('/compare', checkout);
  assert.equal(comparison.status, 'resolved');
  assert.deepEqual(comparison.winnerIds, [b.id]);
  assert.equal(comparison.options.find((item) => item.cardId === a.id).cashbackMinor, 1000);
  assert.equal(comparison.options.find((item) => item.cardId === b.id).cashbackMinor, 1500);
  assert.equal((await request('/compare', { ...checkout, merchantId: 'family' })).status, 'resolved');
  assert.equal((await request('/resolve', { ...checkout, merchantId: 'city-market' })).status, 'branch_required');
  assert.ok((await request(`/merchants/city-market/branches?q=${encodeURIComponent('Полевая')}`)).some((branch) => branch.id === 'field'));
  assert.equal((await request('/resolve', { ...checkout, merchantId: 'city-market', branchId: 'central' })).status, 'unknown');
  assert.equal((await request('/compare', { ...checkout, merchantId: 'city-market', branchId: 'garden' })).options.length, 0);

  const payment = { ...checkout, amountMinor: 40000, cardId: a.id, id: 'one-purchase' };
  const logged = await request('/purchases', payment);
  assert.equal(logged.purchase.cashbackMinor, 1000);
  assert.deepEqual((await request('/purchases', payment)).purchase, logged.purchase);
  const exhausted = await request('/compare', checkout);
  assert.equal(exhausted.options.find((item) => item.cardId === a.id).cashbackMinor, 0);

  const corrected = await request('/purchases/one-purchase', { ...payment, cardId: b.id }, 'PUT');
  assert.equal(corrected.purchase.cashbackMinor, 1200);
  assert.equal((await request('/purchases')).length, 1);
  const afterEdit = await request('/compare', checkout);
  assert.equal(afterEdit.options.find((item) => item.cardId === a.id).cashbackMinor, 1000);

  const next = { ...checkout, date: '2027-01-05' };
  assert.deepEqual(new Set((await request('/compare', next)).incompleteCardIds), new Set([a.id, b.id]));
  await request('/offers', {
    ...period, startDate: '2027-01-01', endDate: '2027-01-31', cardId: a.id, rateBps: 500,
    capMinor: 3000, openingUsedMinor: 0, minimumPurchaseMinor: 50000,
  });
  const belowMinimum = { ...next, merchantId: 'city-market', amountMinor: 49999 };
  assert.equal((await request('/resolve', belowMinimum)).status, 'resolved');
  assert.deepEqual((await request('/compare', belowMinimum)).options, []);
  assert.equal((await request('/compare', { ...belowMinimum, amountMinor: 50000 })).status, 'branch_required');
  assert.equal((await request('/compare', next)).options[0].cashbackMinor, 2500);

  await stop();
  await start();
  assert.equal((await request('/purchases'))[0].cardId, b.id);
  assert.equal((await request('/compare', next)).options[0].cashbackMinor, 2500);

  await request('/cards/' + b.id, { name: 'Переименованная' }, 'PUT');
  assert.equal((await request('/purchases'))[0].cardName, 'Переименованная');
  const offerPath = '/offers/' + decemberOffer.id;
  await request(offerPath, { ...decemberOffer, rateBps: 600, historyMode: 'future' }, 'PUT');
  assert.equal((await request('/purchases'))[0].cashbackMinor, 1200);
  await request(offerPath, { ...decemberOffer, mccs: ['5812'], historyMode: 'recalculate' }, 'PUT');
  assert.equal((await request('/purchases'))[0].cashbackMinor, 0);
  await request(offerPath, null, 'DELETE');
  assert.deepEqual((await request('/cards?date=' + checkout.date)).find(({ id }) => id === b.id).offers, []);

  const januaryPayment = await request('/purchases', { ...next, cardId: a.id, id: 'keep-cashback' });
  assert.equal(januaryPayment.purchase.cashbackMinor, 2500);
  await request('/cards/' + a.id, null, 'DELETE');
  await stop();
  await start();
  assert.deepEqual((await request('/cards?date=' + next.date)).map(({ id }) => id), [b.id]);
  assert.equal((await request('/purchases')).find(({ id }) => id === 'keep-cashback').cashbackMinor, 2500);
});
