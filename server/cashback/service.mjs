import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { activeOn, equivalentOffers, rankCards, remainingCap, replay } from './rules.mjs';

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

  CREATE TABLE IF NOT EXISTS cashback_archived_cards (
    id TEXT PRIMARY KEY NOT NULL REFERENCES cashback_cards (id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS cashback_archived_offers (
    id TEXT PRIMARY KEY NOT NULL REFERENCES cashback_offers (id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS cashback_purchase_calculations (
    purchase_id TEXT PRIMARY KEY NOT NULL REFERENCES cashback_purchases (id),
    calculation TEXT NOT NULL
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

function normalizeOffer(input) {
  const startDate = requireDate(input.startDate);
  const endDate = requireDate(input.endDate);
  if (startDate > endDate) fail('Начало периода должно быть раньше окончания или совпадать с ним.');
  return {
    cardId: requireText(input.cardId, 'Карта'),
    rateBps: requireInteger(input.rateBps, 'Ставка', 0, 10_000),
    mccs: requireCodes(input.mccs),
    startDate,
    endDate,
    minimumPurchaseMinor: requireInteger(input.minimumPurchaseMinor ?? 0, 'Минимальная сумма покупки'),
    capMinor: input.capMinor == null ? null : requireInteger(input.capMinor, 'Лимит'),
    openingUsedMinor: input.openingUsedMinor == null ? null : requireInteger(input.openingUsedMinor, 'Уже учтено'),
    capId: input.capId == null ? null : requireText(input.capId, 'Общий лимит'),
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

function offerView(offer, profile, usage) {
  const { sequence, ...fields } = offer;
  const cap = profile.caps.get(offer.capId);
  return {
    ...fields,
    capMinor: cap?.limitMinor ?? null,
    openingUsedMinor: cap?.openingUsedMinor ?? null,
    remainingMinor: cap ? remainingCap(cap, usage).remainingMinor : null,
    capStartDate: cap?.startDate ?? null,
    capEndDate: cap?.endDate ?? null,
    sharedCap: Boolean(cap && profile.offersByCard.get(offer.cardId).some((other) =>
      other.id !== offer.id && other.capId === cap.id)),
  };
}

function historicalOffer(offer, caps) {
  return { ...offer, historicalCap: caps.get(offer.capId) ?? null };
}

function purchaseView({ calculation, ...purchase }, ledger) {
  return { ...purchase, cashbackMinor: ledger.get(purchase.id).cashbackMinor };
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
    cards: db.prepare(`
      SELECT id, name FROM cashback_cards c
      WHERE NOT EXISTS (SELECT 1 FROM cashback_archived_cards a WHERE a.id = c.id)
      ORDER BY rowid
    `),
    caps: db.prepare(`
      SELECT id, card_id AS cardId, start_date AS startDate, end_date AS endDate,
             limit_minor AS limitMinor, opening_used_minor AS openingUsedMinor
      FROM cashback_caps
    `),
    offers: db.prepare(`
      SELECT sequence, id, card_id AS cardId, rate_bps AS rateBps, mccs,
             start_date AS startDate, end_date AS endDate, cap_id AS capId,
             minimum_purchase_minor AS minimumPurchaseMinor
      FROM cashback_offers o
      WHERE NOT EXISTS (SELECT 1 FROM cashback_archived_offers a WHERE a.id = o.id)
        AND NOT EXISTS (SELECT 1 FROM cashback_archived_cards a WHERE a.id = o.card_id)
      ORDER BY sequence
    `),
    purchases: db.prepare(`
      SELECT p.id, p.amount_minor AS amountMinor, p.date, p.card_id AS cardId, c.name AS cardName,
             p.merchant_id AS merchantId, p.branch_id AS branchId, p.merchant_name AS merchantName,
             p.codes, h.calculation
      FROM cashback_purchases p JOIN cashback_cards c ON c.id = p.card_id
      LEFT JOIN cashback_purchase_calculations h ON h.purchase_id = p.id
      ORDER BY p.date, p.sequence
    `),
    insertCard: db.prepare('INSERT INTO cashback_cards (id, name) VALUES (?, ?)'),
    renameCard: db.prepare('UPDATE cashback_cards SET name = ? WHERE id = ?'),
    archiveCard: db.prepare('INSERT INTO cashback_archived_cards (id) VALUES (?)'),
    insertCap: db.prepare(`
      INSERT INTO cashback_caps (id, card_id, start_date, end_date, limit_minor, opening_used_minor)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    insertOffer: db.prepare(`
      INSERT INTO cashback_offers (id, card_id, rate_bps, mccs, start_date, end_date, cap_id, minimum_purchase_minor)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateCap: db.prepare('UPDATE cashback_caps SET limit_minor = ?, opening_used_minor = ? WHERE id = ?'),
    updateOffer: db.prepare(`
      UPDATE cashback_offers SET rate_bps = ?, mccs = ?, start_date = ?, end_date = ?, cap_id = ?, minimum_purchase_minor = ?
      WHERE id = ?
    `),
    archiveOffer: db.prepare('INSERT INTO cashback_archived_offers (id) VALUES (?)'),
    archiveExists: db.prepare(`
      SELECT 'card' AS kind FROM cashback_archived_cards WHERE id = ?
      UNION ALL SELECT 'offer' AS kind FROM cashback_archived_offers WHERE id = ?
    `),
    saveCalculation: db.prepare(`
      INSERT INTO cashback_purchase_calculations (purchase_id, calculation) VALUES (?, ?)
      ON CONFLICT (purchase_id) DO UPDATE SET calculation = excluded.calculation
    `),
    clearCalculation: db.prepare('DELETE FROM cashback_purchase_calculations WHERE purchase_id = ?'),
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
    const purchases = statements.purchases.all().map((purchase) => ({
      ...purchase, codes: JSON.parse(purchase.codes), calculation: JSON.parse(purchase.calculation),
    }));
    return { cards, caps, offers, offersByCard, purchases };
  }

  function awards(profile, date) {
    return replay(profile.purchases, profile.offersByCard, profile.caps, date);
  }

  function currentPurchase(profile, record) {
    return purchaseView(record, awards(profile).ledger);
  }

  function requireCard(cards, cardId) {
    if (!cards.some((card) => card.id === cardId)) fail('Карта не найдена.', 404);
  }

  function createCard(input) {
    const card = { id: randomUUID(), name: requireText(input.name, 'Название карты', 60) };
    statements.insertCard.run(card.id, card.name);
    return card;
  }

  function renameCard(id, input) {
    const name = requireText(input.name, 'Название карты', 60);
    return transaction(() => {
      requireCard(state().cards, id);
      statements.renameCard.run(name, id);
      return { id, name };
    }, true);
  }

  function selectCap(profile, input, previous) {
    const { cardId, startDate, endDate, capMinor, openingUsedMinor, capId: requestedCapId } = input;
    if (requestedCapId !== null) {
      const cap = profile.caps.get(requestedCapId);
      const available = profile.offersByCard.get(cardId).some((offer) => offer.capId === requestedCapId);
      if (!cap || cap.cardId !== cardId || !available || startDate < cap.startDate || endDate > cap.endDate) {
        fail('Общий лимит должен принадлежать этой карте и охватывать весь период предложения.');
      }
      if ((capMinor !== null && capMinor !== cap.limitMinor) ||
          (openingUsedMinor !== null && openingUsedMinor !== cap.openingUsedMinor)) {
        fail('Указанные суммы отличаются от условий общего лимита.');
      }
      return requestedCapId;
    }
    if (capMinor === null) {
      if (openingUsedMinor !== null && openingUsedMinor !== 0) fail('Учтённая сумма требует лимита.');
      return null;
    }
    if (openingUsedMinor !== null && openingUsedMinor > capMinor) fail('Учтённая сумма превышает лимит.');

    const originalCap = profile.caps.get(previous?.capId);
    if (originalCap && originalCap.startDate === startDate && originalCap.endDate === endDate &&
        !profile.offersByCard.get(cardId).some((offer) => offer.id !== previous.id && offer.capId === originalCap.id)) {
      statements.updateCap.run(capMinor, openingUsedMinor, originalCap.id);
      return originalCap.id;
    }
    const capId = randomUUID();
    statements.insertCap.run(capId, cardId, startDate, endDate, capMinor, openingUsedMinor);
    return capId;
  }

  function preserveCalculations(profile, cardId, replacement, previous) {
    const { ledger } = awards(profile);
    for (const purchase of profile.purchases) {
      if (purchase.cardId !== cardId) continue;
      const saved = purchase.calculation;
      const offers = saved?.offers ?? profile.offersByCard.get(cardId).map((offer) => historicalOffer(offer, profile.caps));
      // Recalculate the original period, keeping any previously frozen rules for other categories.
      const recalculate = replacement && activeOn(previous, purchase.date);
      const calculation = recalculate
        ? { offers: [...offers.filter(({ id }) => id !== replacement.id), replacement], zeroIfNoOffers: true }
        : { offers, zeroIfNoOffers: saved?.zeroIfNoOffers ?? false, fixed: ledger.get(purchase.id) };
      statements.saveCalculation.run(purchase.id, JSON.stringify(calculation));
    }
  }

  function createOffer(input) {
    const normalized = normalizeOffer(input);
    const { cardId, rateBps, mccs, startDate, endDate, minimumPurchaseMinor } = normalized;
    return transaction(() => {
      const profile = state();
      requireCard(profile.cards, cardId);
      const capId = selectCap(profile, normalized);

      const id = randomUUID();
      statements.insertOffer.run(id, cardId, rateBps, JSON.stringify(mccs), startDate, endDate, capId, minimumPurchaseMinor);
      const updated = state();
      const offer = updated.offers.find((entry) => entry.id === id);
      return offerView(offer, updated, awards(updated, endDate).usage);
    }, true);
  }

  function updateOffer(id, input) {
    const normalized = normalizeOffer(input);
    const { cardId, rateBps, mccs, startDate, endDate, minimumPurchaseMinor } = normalized;
    const { historyMode } = input;
    if (historyMode !== 'future' && historyMode !== 'recalculate') fail('Выберите, как применить изменения.');
    return transaction(() => {
      const profile = state();
      const previous = profile.offers.find((offer) => offer.id === id && offer.cardId === cardId);
      if (!previous) fail('Категория не найдена.', 404);
      if ((input.originalStartDate !== undefined || input.originalEndDate !== undefined) &&
        (input.originalStartDate !== previous.startDate || input.originalEndDate !== previous.endDate)) {
        fail('Период категории изменился. Откройте редактирование заново.', 409);
      }
      const capId = selectCap(profile, normalized, previous);
      statements.updateOffer.run(rateBps, JSON.stringify(mccs), startDate, endDate, capId, minimumPurchaseMinor, id);
      const updated = state();
      const offer = updated.offers.find((entry) => entry.id === id);
      const replacement = historyMode === 'recalculate' ? historicalOffer(offer, updated.caps) : null;
      preserveCalculations(profile, cardId, replacement, previous);
      const final = state();
      return offerView(offer, final, awards(final, endDate).usage);
    }, true);
  }

  function deleteOffer(id) {
    return transaction(() => {
      if (statements.archiveExists.get(id, id)?.kind === 'offer') return { id };
      const profile = state();
      const offer = profile.offers.find((entry) => entry.id === id);
      if (!offer) fail('Категория не найдена.', 404);
      preserveCalculations(profile, offer.cardId);
      statements.archiveOffer.run(id);
      return { id };
    }, true);
  }

  function deleteCard(id) {
    return transaction(() => {
      if (statements.archiveExists.get(id, id)?.kind === 'card') return { id };
      const profile = state();
      requireCard(profile.cards, id);
      preserveCalculations(profile, id);
      statements.archiveCard.run(id);
      return { id };
    }, true);
  }

  function listCards(date) {
    const throughDate = requireDate(date);
    return transaction(() => {
      const profile = state();
      const { usage } = awards(profile, throughDate);
      return profile.cards.map((card) => ({
        ...card,
        offers: profile.offersByCard.get(card.id).map((offer) => offerView(offer, profile, usage)),
      }));
    });
  }

  function calculationForEdit(profile, previous, { cardId, date }) {
    const active = profile.offersByCard.has(cardId);
    const historical = previous?.cardId === cardId && previous.calculation;
    if (!active && !historical) fail('Карта не найдена.', 404);
    if (!historical || (active && previous.date !== date)) return null;
    const { fixed, ...calculation } = historical;
    return calculation;
  }

  function equivalentCodes(input) {
    const date = requireDate(input.date);
    const codes = requireCodes(input.codes);
    const amountMinor = input.amountMinor == null ? undefined : requireInteger(input.amountMinor, 'Сумма покупки');
    return transaction(() => {
      const profile = state();
      const { cardId, purchaseId } = input;
      if (cardId === undefined) return equivalentOffers(profile.offers, { date, codes, amountMinor });
      const previous = profile.purchases.find((purchase) => purchase.id === purchaseId);
      const calculation = calculationForEdit(profile, previous, { cardId, date });
      const offers = calculation?.offers ?? profile.offersByCard.get(cardId);
      return equivalentOffers(offers, { date, codes, amountMinor });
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
      const { ledger } = awards(profile);
      return profile.purchases.map((purchase) => purchaseView(purchase, ledger)).reverse();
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
      const calculation = calculationForEdit(profile, previous, purchase);
      const offers = calculation?.offers ?? profile.offersByCard.get(purchase.cardId);
      if (!equivalentOffers(offers, purchase)) fail('Уточните точку покупки.', 409);

      const statement = previous ? statements.updatePurchase : statements.insertPurchase;
      statement.run(
        purchase.amountMinor, purchase.date, purchase.cardId, purchase.merchantId,
        purchase.branchId, purchase.merchantName, JSON.stringify(purchase.codes), purchase.id,
      );
      if (calculation) statements.saveCalculation.run(purchase.id, JSON.stringify(calculation));
      else if (previous?.calculation) statements.clearCalculation.run(purchase.id);
      const updated = state();
      const record = updated.purchases.find(({ id }) => id === purchase.id);
      return currentPurchase(updated, record);
    }, true);
  }

  return {
    createCard, renameCard, deleteCard, createOffer, updateOffer, deleteOffer, listCards,
    equivalentCodes, compare, listPurchases, getPurchase, savePurchase, close: () => db.close(),
  };
}
