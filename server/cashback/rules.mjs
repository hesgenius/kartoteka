export function activeOn(offer, date) {
  return offer.startDate <= date && date <= offer.endDate;
}

function meetsMinimum(offer, amountMinor = Infinity) {
  return amountMinor >= offer.minimumPurchaseMinor;
}

export function equivalentOffers(offers, { date, codes, cardId, amountMinor }) {
  if (codes.length === 1) return true;
  const relevant = offers.filter((offer) =>
    activeOn(offer, date) && meetsMinimum(offer, amountMinor) && (cardId === undefined || cardId === offer.cardId),
  );
  return relevant.every(({ mccs }) =>
    codes.every((code) => mccs.includes(code) === mccs.includes(codes[0])),
  );
}

export function remainingCap(cap, usage) {
  const used = usage.used.get(cap.id) ?? 0;
  const upper = Math.max(0, cap.limitMinor - (cap.openingUsedMinor ?? 0) - used);
  const known = upper === 0 || (cap.openingUsedMinor !== null && !usage.uncertain.has(cap.id));
  return { upper, remainingMinor: known ? upper : null };
}

function roundAward(amountMinor, rateBps) {
  return Number((BigInt(amountMinor) * BigInt(rateBps) + 5000n) / 10_000n);
}

function optionFor(offer, amountMinor, caps, usage) {
  const uncappedMinor = roundAward(amountMinor, offer.rateBps);
  const allowance = offer.capId === null
    ? { upper: uncappedMinor, remainingMinor: null }
    : remainingCap(offer.historicalCap ?? caps.get(offer.capId), usage);
  const upper = Math.min(uncappedMinor, allowance.upper);
  const known = offer.capId === null || allowance.remainingMinor !== null || upper === 0;
  return { offer, uncappedMinor, upper, lower: known ? upper : 0, remainingMinor: allowance.remainingMinor };
}

function preferOption(a, b) {
  return Number(a.offer.capId !== null) - Number(b.offer.capId !== null) || a.offer.sequence - b.offer.sequence;
}

function evaluateOffers(offers, amountMinor, caps, usage) {
  const options = offers.map((offer) => optionFor(offer, amountMinor, caps, usage));
  if (options.length === 0) return { cashbackMinor: 0, upper: 0, possibleCaps: new Set([null]), option: null };

  const best = options.sort((a, b) => b.lower - a.lower || preferOption(a, b))[0];
  const upper = options.reduce((maximum, option) => Math.max(maximum, option.upper), 0);
  const possible = options.filter((option) =>
    option.upper > best.lower || (option.upper === best.lower && preferOption(option, best) <= 0),
  );
  const cashbackMinor = upper === best.lower ? upper : null;
  const option = cashbackMinor === null
    ? possible.sort((a, b) => b.upper - a.upper || preferOption(a, b))[0]
    : best;
  return { cashbackMinor, upper, possibleCaps: new Set(possible.map(({ offer }) => offer.capId)), option };
}

function awardPurchase(purchase, offers, caps, usage) {
  const active = offers.filter((offer) => activeOn(offer, purchase.date));
  const evaluations = purchase.codes.map((code) => evaluateOffers(
    active.filter((offer) => offer.mccs.includes(code) && meetsMinimum(offer, purchase.amountMinor)),
    purchase.amountMinor,
    caps,
    usage,
  ));
  const first = evaluations[0].cashbackMinor;
  const hasTerms = active.length > 0 || purchase.calculation?.zeroIfNoOffers;
  const cashbackMinor = hasTerms && evaluations.every((evaluation) => evaluation.cashbackMinor === first)
    ? first : null;
  const possibleCaps = new Set(evaluations.flatMap((evaluation) => [...evaluation.possibleCaps]));
  if (cashbackMinor !== null && possibleCaps.size === 1) {
    return { cashbackMinor, capId: [...possibleCaps][0], uncertainCaps: [] };
  }
  // An ambiguous award can reduce the balance of any candidate cap.
  return { cashbackMinor, capId: null, uncertainCaps: cashbackMinor === 0 ? [] : [...possibleCaps].filter(Boolean) };
}

function accountForAward(usage, award) {
  if (award.capId !== null) {
    usage.used.set(award.capId, (usage.used.get(award.capId) ?? 0) + award.cashbackMinor);
  }
  for (const capId of award.uncertainCaps) usage.uncertain.add(capId);
}

export function replay(purchases, offersByCard, caps, throughDate = '9999-12-31') {
  const ledger = new Map();
  const usage = { used: new Map(), uncertain: new Set() };
  // Confirmed historical awards have already used the cap, even if a new entry is backdated.
  for (const { calculation } of purchases) {
    if (calculation?.fixed) accountForAward(usage, calculation.fixed);
  }
  for (const purchase of purchases) {
    if (purchase.date > throughDate) break;

    const offers = purchase.calculation?.offers ?? offersByCard.get(purchase.cardId) ?? [];
    const fixed = purchase.calculation?.fixed;
    const award = fixed ?? awardPurchase(purchase, offers, caps, usage);
    ledger.set(purchase.id, award);
    if (!fixed) accountForAward(usage, award);
  }
  return { ledger, usage };
}

export function rankCards({ cards, offersByCard, caps }, { amountMinor, date, code }, usage) {
  const options = [];
  const incomplete = new Map();
  for (const card of cards) {
    const active = (offersByCard.get(card.id) ?? []).filter((offer) => activeOn(offer, date));
    if (active.length === 0) {
      incomplete.set(card.id, Infinity);
      continue;
    }

    const eligible = active.filter((offer) => offer.mccs.includes(code) && meetsMinimum(offer, amountMinor));
    if (eligible.length === 0) continue;

    const { cashbackMinor, upper, option } = evaluateOffers(eligible, amountMinor, caps, usage);
    if (cashbackMinor === null) incomplete.set(card.id, upper);
    options.push({
      cardId: card.id,
      cardName: card.name,
      cashbackMinor,
      uncappedMinor: option.uncappedMinor,
      remainingMinor: option.remainingMinor,
      rateBps: option.offer.rateBps,
    });
  }

  options.sort((a, b) => (b.cashbackMinor ?? -1) - (a.cashbackMinor ?? -1));
  const maximum = options[0]?.cashbackMinor ?? 0;
  const winnerIds = maximum > 0
    ? options.filter(({ cashbackMinor }) => cashbackMinor === maximum).map(({ cardId }) => cardId)
    : [];
  const incompleteCardIds = [...incomplete]
    .filter(([, upper]) => upper >= maximum)
    .map(([cardId]) => cardId);
  return { options, winnerIds, incompleteCardIds };
}
