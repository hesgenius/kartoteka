import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { equivalentOffers, rankCards, remainingCap, replay } from './rules.mjs';

const schema = `
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS cashback_cards (
    id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS cashback_caps (
    id TEXT NOT NULL UNIQUE,
    card_id TEXT NOT NULL REFERENCES cashback_cards (id),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    limit_minor INTEGER NOT NULL,
    opening_used_minor INTEGER
  ) STRICT;

  CREATE TABLE IF NOT EXISTS cashback_offers (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    card_id TEXT NOT NULL REFERENCES cashback_cards (id),
    cap_id TEXT REFERENCES cashback_caps (id),
    rate_bps INTEGER NOT NULL,
    mccs TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    minimum_purchase_minor INTEGER NOT NULL DEFAULT 0 CHECK (minimum_purchase_minor >= 0)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS cashback_purchases (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    amount_minor INTEGER NOT NULL,
    date TEXT NOT NULL,
    card_id TEXT NOT NULL REFERENCES cashback_cards (id),
    merchant_id TEXT NOT NULL,
    branch_id TEXT,
    merchant_name TEXT NOT NULL,
    codes TEXT NOT NULL
  ) STRICT;
`;

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function requireText(text, label, max = 256) {
  if (typeof text !== 'string' || !text.trim() || text.trim().length > max) {
    fail(`Проверьте поле «${label}».`);
  }
  return text.trim();
}

function requireInteger(value, label, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    fail(`Проверьте поле «${label}».`);
  }
  return value;
}

function requireDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    fail('Укажите календарную дату.');
  }
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    fail('Укажите календарную дату.');
  }
  return date;
}

function requireCodes(codes) {
  if (!Array.isArray(codes) || !codes.length || codes.some((code) => typeof code !== 'string' || !/^\d{4}$/.test(code))) {
    fail('Укажите хотя бы один четырёхзначный MCC.');
  }
  return [...new Set(codes)].sort();
}

function normalizePurchase(input) {
  const edit = input.edit ?? false;
  if (typeof edit !== 'boolean') fail('Проверьте режим записи покупки.');
  return {
    id: requireText(input.id, 'Идентификатор записи'),
    amountMinor: requireInteger(input.amountMinor, 'Сумма покупки', 1),
    date: requireDate(input.date),
    cardId: requireText(input.cardId, 'Карта'),
    merchantId: requireText(input.merchantId, 'Магазин'),
    branchId: input.branchId == null ? null : requireText(input.branchId, 'Точка'),
    merchantName: requireText(input.merchantName, 'Название магазина'),
    codes: requireCodes(input.codes),
    edit,
  };
}

function samePurchase(previous, next) {
  return previous.amountMinor === next.amountMinor &&
    previous.date === next.date &&
    previous.cardId === next.cardId &&
    previous.merchantId === next.merchantId &&
    previous.branchId === next.branchId &&
    previous.merchantName === next.merchantName &&
    previous.codes.length === next.codes.length &&
    previous.codes.every((code, index) => code === next.codes[index]);
}

function withOfferBalance(offer, caps, usage) {
  const { sequence, ...fields } = offer;
  const cap = caps.get(offer.capId);
  return {
    ...fields,
    capMinor: cap?.limitMinor ?? null,
    openingUsedMinor: cap?.openingUsedMinor ?? null,
    remainingMinor: cap ? remainingCap(cap, usage).remainingMinor : null,
  };
}

export function createCashbackService(databasePath) {
  const db = new DatabaseSync(databasePath);
  try {
    db.exec(schema);
    db.exec('BEGIN IMMEDIATE');
    const columns = db.prepare('PRAGMA table_info(cashback_offers)').all();
    if (!columns.some(({ name }) => name === 'minimum_purchase_minor')) {
      db.exec(`ALTER TABLE cashback_offers ADD COLUMN minimum_purchase_minor
        INTEGER NOT NULL DEFAULT 0 CHECK (minimum_purchase_minor >= 0)`);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }

  const statements = {
    cards: db.prepare('SELECT id, name FROM cashback_cards ORDER BY rowid'),
    caps: db.prepare(`
      SELECT id, card_id AS cardId, start_date AS startDate, end_date AS endDate,
             limit_minor AS limitMinor, opening_used_minor AS openingUsedMinor
      FROM cashback_caps
    `),
    offers: db.prepare(`
      SELECT sequence, id, card_id AS cardId, rate_bps AS rateBps, mccs,
             start_date AS startDate, end_date AS endDate, cap_id AS capId,
             minimum_purchase_minor AS minimumPurchaseMinor
      FROM cashback_offers ORDER BY sequence
    `),
    purchases: db.prepare(`
      SELECT p.id, p.amount_minor AS amountMinor, p.date, p.card_id AS cardId, c.name AS cardName,
             p.merchant_id AS merchantId, p.branch_id AS branchId, p.merchant_name AS merchantName, p.codes
      FROM cashback_purchases p JOIN cashback_cards c ON c.id = p.card_id
      ORDER BY p.date, p.sequence
    `),
    insertCard: db.prepare('INSERT INTO cashback_cards (id, name) VALUES (?, ?)'),
    insertCap: db.prepare(`
      INSERT INTO cashback_caps (id, card_id, start_date, end_date, limit_minor, opening_used_minor)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    insertOffer: db.prepare(`
      INSERT INTO cashback_offers (id, card_id, rate_bps, mccs, start_date, end_date, cap_id, minimum_purchase_minor)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertPurchase: db.prepare(`
      INSERT INTO cashback_purchases (amount_minor, date, card_id, merchant_id, branch_id, merchant_name, codes, id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updatePurchase: db.prepare(`
      UPDATE cashback_purchases
      SET amount_minor = ?, date = ?, card_id = ?, merchant_id = ?, branch_id = ?, merchant_name = ?, codes = ?
      WHERE id = ?
    `),
  };

  function transaction(action, write = false) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function state() {
    const cards = statements.cards.all().map((card) => ({ ...card }));
    const caps = new Map(statements.caps.all().map((cap) => [cap.id, cap]));
    const offers = statements.offers.all().map((offer) => ({ ...offer, mccs: JSON.parse(offer.mccs) }));
    const offersByCard = new Map(cards.map((card) => [card.id, []]));
    for (const offer of offers) offersByCard.get(offer.cardId).push(offer);
    const purchases = statements.purchases.all().map((purchase) => ({ ...purchase, codes: JSON.parse(purchase.codes) }));
    return { cards, caps, offers, offersByCard, purchases };
  }

  function awards(profile, date) {
    return replay(profile.purchases, profile.offersByCard, profile.caps, date);
  }

  function currentPurchase(profile, record) {
    return { ...record, cashbackMinor: awards(profile).paid.get(record.id) };
  }

  function requireCard(cards, cardId) {
    if (!cards.some((card) => card.id === cardId)) fail('Карта не найдена.', 404);
  }

  function createCard(input) {
    const card = { id: randomUUID(), name: requireText(input.name, 'Название карты', 60) };
    statements.insertCard.run(card.id, card.name);
    return card;
  }

  function createOffer(input) {
    const cardId = requireText(input.cardId, 'Карта');
    const rateBps = requireInteger(input.rateBps, 'Ставка', 0, 10_000);
    const mccs = requireCodes(input.mccs);
    const startDate = requireDate(input.startDate);
    const endDate = requireDate(input.endDate);
    if (startDate > endDate) fail('Начало периода должно быть раньше окончания или совпадать с ним.');

    const limitMinor = input.capMinor == null ? null : requireInteger(input.capMinor, 'Лимит');
    const minimumPurchaseMinor = requireInteger(input.minimumPurchaseMinor ?? 0, 'Минимальная сумма покупки');
    const openingUsedMinor = input.openingUsedMinor == null
      ? null
      : requireInteger(input.openingUsedMinor, 'Уже учтено');
    const requestedCapId = input.capId == null ? null : requireText(input.capId, 'Общий лимит');

    return transaction(() => {
      const profile = state();
      requireCard(profile.cards, cardId);

      let capId = requestedCapId;
      if (capId !== null) {
        const cap = profile.caps.get(capId);
        if (!cap || cap.cardId !== cardId || startDate < cap.startDate || endDate > cap.endDate) {
          fail('Общий лимит должен принадлежать этой карте и охватывать весь период предложения.');
        }
        if ((limitMinor !== null && limitMinor !== cap.limitMinor) ||
            (openingUsedMinor !== null && openingUsedMinor !== cap.openingUsedMinor)) {
          fail('Указанные суммы отличаются от условий общего лимита.');
        }
      } else if (limitMinor !== null) {
        if (openingUsedMinor !== null && openingUsedMinor > limitMinor) fail('Учтённая сумма превышает лимит.');
        capId = randomUUID();
        statements.insertCap.run(capId, cardId, startDate, endDate, limitMinor, openingUsedMinor);
      } else if (openingUsedMinor !== null && openingUsedMinor !== 0) {
        fail('Учтённая сумма требует лимита.');
      }

      const id = randomUUID();
      statements.insertOffer.run(id, cardId, rateBps, JSON.stringify(mccs), startDate, endDate, capId, minimumPurchaseMinor);
      const updated = state();
      const offer = updated.offers.find((entry) => entry.id === id);
      return withOfferBalance(offer, updated.caps, awards(updated, endDate).usage);
    }, true);
  }

  function listCards(date) {
    const throughDate = requireDate(date);
    return transaction(() => {
      const profile = state();
      const { usage } = awards(profile, throughDate);
      return profile.cards.map((card) => ({
        ...card,
        offers: profile.offersByCard.get(card.id).map((offer) => withOfferBalance(offer, profile.caps, usage)),
      }));
    });
  }

  function equivalentCodes(input) {
    const date = requireDate(input.date);
    const codes = requireCodes(input.codes);
    const amountMinor = input.amountMinor == null ? undefined : requireInteger(input.amountMinor, 'Сумма покупки');
    return transaction(() => {
      const profile = state();
      if (input.cardId !== undefined) requireCard(profile.cards, input.cardId);
      return equivalentOffers(profile.offers, { date, codes, cardId: input.cardId, amountMinor });
    });
  }

  function compare(input) {
    const amountMinor = requireInteger(input.amountMinor, 'Сумма покупки', 1);
    const date = requireDate(input.date);
    const codes = requireCodes(input.codes);
    return transaction(() => {
      const profile = state();
      if (!equivalentOffers(profile.offers, { date, codes, amountMinor })) fail('Уточните точку покупки.', 409);
      const { usage } = awards(profile, date);
      return rankCards(profile, { amountMinor, date, code: codes[0] }, usage);
    });
  }

  function listPurchases() {
    return transaction(() => {
      const profile = state();
      const { paid } = awards(profile);
      return profile.purchases.map((purchase) => ({ ...purchase, cashbackMinor: paid.get(purchase.id) })).reverse();
    });
  }

  function getPurchase(id) {
    return transaction(() => {
      const profile = state();
      const purchase = profile.purchases.find((entry) => entry.id === id);
      return purchase ? currentPurchase(profile, purchase) : null;
    });
  }

  function savePurchase(input) {
    const purchase = normalizePurchase(input);
    return transaction(() => {
      const profile = state();
      const previous = profile.purchases.find(({ id }) => id === purchase.id);
      if (previous && samePurchase(previous, purchase)) return currentPurchase(profile, previous);
      if (previous && !purchase.edit) fail('Покупка с таким идентификатором уже есть.', 409);
      if (!previous && purchase.edit) fail('Покупка не найдена.', 404);
      requireCard(profile.cards, purchase.cardId);
      if (!equivalentOffers(profile.offers, purchase)) fail('Уточните точку покупки.', 409);

      const statement = previous ? statements.updatePurchase : statements.insertPurchase;
      statement.run(
        purchase.amountMinor, purchase.date, purchase.cardId, purchase.merchantId,
        purchase.branchId, purchase.merchantName, JSON.stringify(purchase.codes), purchase.id,
      );
      const updated = state();
      const record = updated.purchases.find(({ id }) => id === purchase.id);
      return currentPurchase(updated, record);
    }, true);
  }

  return { createCard, createOffer, listCards, equivalentCodes, compare, listPurchases, getPurchase, savePurchase, close: () => db.close() };
}
