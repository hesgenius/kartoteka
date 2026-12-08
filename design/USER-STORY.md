# Family cashback web app

## Product goal

As a family member with several cashback cards, I want to check which card will earn the most for my purchase before I pay, so that I miss fewer cashback opportunities.

Today, the shopper consults Excel to remember card offers and compare their eligible merchant category codes (MCCs) with the shop's MCC. In a checkout queue, this takes time. At the start of a new month, offers may be stale. Even when the MCC matches, a cashback cap may change which card earns the most.

The outcome is fewer purchases where another card the shopper already holds would have earned more. For the initial solo test, compare choices against the existing Excel workflow and use the actual offer terms and remaining allowances to judge each choice.

## Build order and interface

The first build includes card and offer setup, purchase comparison, purchase logging and corrections, offer refresh, and in-app shop search. Verify the comparison with controlled MCC fixtures, then connect the shop picker to the same comparison before calling the first build complete. Checkout starts with a purchase amount and a shop or chain. Ask for a branch only when the server needs it to establish the applicable cashback terms.

Design the web app for phone use at checkout. The main flow is **Check purchase → see the recommended card → log what I paid**. Provide access to **Cards and offers** for setup and renewals and **Purchase history** for corrections. On the result, lead with the card name and estimated cashback. Explain when the remaining allowance affects the choice and keep **Log purchase** available on the result.

## First build

### US-01 · Save a card to my profile

**As a** family member with several cards, **I want to** save each card under a name I recognize, **so that** I can identify the recommended card quickly at checkout.

```gherkin
Scenario: Save a card using a recognizable name
  Given I am viewing the cards in my profile
  When I save a card named "Everyday groceries"
  Then "Everyday groceries" is available when I set up offers and log purchases
```

### US-02 · Record my current cashback offers

**As a** cardholder, **I want to** enter each offer's eligible MCCs, rate, effective period, and applicable cap, **so that** the app can estimate how much cashback I can still earn.

```gherkin
Scenario: Save a card's cashback offer
  Given I have saved a card in my profile
  When I save a 5% offer for MCC 5411 with a cashback cap of 100 for January
  Then the offer is available for purchases with MCC 5411 dated in January

Scenario: Set up a card with cashback already used
  Given I start tracking a January offer with a cap of 100 partway through the month
  When I enter 75 as the cashback already counted toward the cap
  Then the app shows 25 of remaining allowance before any newly logged purchases
```

### US-03 · Compare cards before paying

**As a** shopper in a queue, **I want to** enter the purchase amount and choose the shop by name, **so that** I can see which of my cards will earn the most without looking up an MCC or entering an address unnecessarily.

```gherkin
Scenario: A lower rate earns more because of a cap
  Given Card A earns 5% for MCC 5411 and has 10 of cashback allowance left
  And Card B earns 3% for MCC 5411 and has enough allowance left
  When I check a purchase of 500 with MCC 5411
  Then Card B is recommended with estimated cashback of 15, ahead of Card A at 10

Scenario: Two cards earn the same cashback
  Given two eligible cards would each earn 15 on the purchase
  When I check the purchase
  Then both cards are shown as tied for the highest estimated cashback

Scenario: No entered offer matches the purchase
  Given none of my current saved offers match MCC 5411
  When I check a purchase with that MCC
  Then the result says "No matching cashback offer"
```

### US-04 · Log the purchase I actually made

**As a** shopper who has just paid, **I want to** confirm the actual amount and card from the checkout result, **so that** future recommendations reflect what I spent.

Prefill the amount, merchant selection, purchase date, and suggested card from the check. Let the shopper correct these details before saving. Retain the merchant identifier and the server's category resolution for cashback calculation. Resolve the selection again if the merchant changes, and recheck applicability if the payment details change. Ask for a branch before updating a cap if the remaining category possibilities would affect that cap differently.

```gherkin
Scenario: Pay with a different card from the recommendation
  Given the checkout result recommends Card B for a purchase of 500
  When I save the purchase with an actual amount of 400 paid using Card A
  Then the purchase is recorded for 400 against Card A and the applicable offer period

Scenario: Check another purchase after using the remaining allowance
  Given a logged purchase used the rest of Card A's cashback allowance for the period
  When I check another purchase covered by the same cap
  Then the estimated cashback from that capped offer is zero
```

### US-05 · Correct a logged purchase

**As a** family member tracking cashback manually, **I want to** correct a purchase I recorded incorrectly, **so that** a mistake does not affect later card recommendations.

```gherkin
Scenario: Correct the card on a purchase
  Given a purchase was logged against Card A
  When I correct the purchase to Card B
  Then cap usage reflects that purchase once, against Card B's applicable offer
```

### US-06 · Refresh offers for a new period

**As a** cardholder whose cashback categories can change each month, **I want to** confirm or update the next period's offers, **so that** I can rely on the current terms when I choose a card.

```gherkin
Scenario: Check a purchase before updating this month's offers
  Given my saved offers for a card expired at the end of January
  When I check a February purchase before entering February's offers
  Then the card is marked as needing an offer update and its January offers are excluded

Scenario: Start a new cap period
  Given I used all of a card's January cashback allowance
  When I check a February purchase under a saved February offer
  Then the estimate uses February's allowance and February's recorded usage
```

### US-07 · Search for and select a shop at checkout

**As a** shopper about to pay, **I want to** find a shop or chain by name inside the app and select it, **so that** the app can determine the applicable cashback without interrupting checkout to ask for an address unless it matters.

```gherkin
Scenario: Select a chain that can be compared without an address
  Given I have entered the purchase amount and date
  When I search by name and select a chain with one reliably resolved MCC
  Then the app keeps the amount and date and enables card comparison without asking for an address

Scenario: Different MCCs lead to the same applicable terms
  Given the server has a reliable set of possible MCCs for a chain
  And each code leads to the same applicable offers and cap allocation for this purchase
  When I select the chain
  Then the app enables comparison without asking for an address
  And the server retains the possible MCCs without assigning an unverified exact code

Scenario: The branch can change the cashback
  When I select a chain for which the server needs a branch to determine the applicable offers
  Then the app explains why and shows branches to choose from
  And I can filter them by address instead of typing an address as a required field
  And the app only uses the category of the branch I selected

Scenario: The server has no reliable category for the selected merchant or branch
  When I select a merchant or branch for which there is insufficient data
  Then the app explains that it cannot compare cards for that selection yet
  And I can choose a different merchant or branch without re-entering the amount or date

Scenario: A shop search returns no matches
  When I search for a name or address that has no matches
  Then the app keeps my query and prompts me to adjust the name or address

Scenario: Shop search or category lookup fails
  When the server cannot complete a search or a category lookup
  Then the app keeps my purchase draft and query
  And I can retry the failed step or return to the search

Scenario: I change the selected location during lookup
  Given the server is resolving the MCC for one location
  When I choose a different location
  Then only the result for my latest selection is used in checkout
```

## Business rules

- Compare the shopper's saved cards by estimated cashback amount. An offer is eligible when its MCC list contains the purchase MCC and its effective period covers the purchase date.
- Resolve category on the server using the merchant identifier and, when needed, the branch identifier. Allow a chain-level comparison when there is a reliable MCC or when all reliably covered possibilities lead to the same applicable offers and cap allocation. A shared retail label does not establish equivalence. If a branch is needed and the server cannot resolve it reliably, withhold the estimate. Missing data and request failures are distinct from a reliable category with no matching offer.
- For the initial model, an eligible percentage offer earns purchase amount × rate, up to its remaining cashback allowance. An uncapped offer uses purchase amount × rate. Remaining allowance is the cap minus opening usage and cashback counted from purchases logged against that cap, with a floor of zero. Offers that share a cap draw from the same allowance.
- A checkout estimate leaves allowance available until the shopper saves a purchase. The saved purchase's actual card, amount, MCC, and date determine which offer and cap apply.
- Opening usage covers cashback already counted before the shopper began logging purchases. Count each purchase once when calculating usage.
- Use the actual purchase date and the effective offer for that date. A new cap period starts a new allowance. If a correction changes the card, date, amount, or MCC, recalculate usage for the affected caps and periods.
- Distinguish an exhausted cap, an expired offer, and unknown usage. An exhausted cap yields zero for that offer. Expired offers are excluded. If missing offer or usage data could change the choice, label the recommendation as based on the offers the app can evaluate.

## Decisions for the implementation specification

The first calculation model assumes percentage offers, caps expressed as cashback amounts, and partial cashback on the purchase that crosses a cap. Check these assumptions against the family's cards. Define how overlapping offers are handled, whether offers share caps, and how amounts are rounded. For first-build shop lookup, choose the MCC data source, define how it distinguishes locations, and decide when a result is reliable enough to use. A manually maintained list of shops the family visits is a starting option.

## First solo acceptance run

1. Set up two cards you use with current offers for a known MCC. Choose amounts so Card A initially earns more and Card B earns more after the first purchase draws down Card A's allowance.
2. Check the first purchase in Excel and in the app. Verify the app recommends Card A and displays the expected cashback.
3. Log the first purchase and check the next one. Verify the remaining allowance and the switch to Card B.
4. Correct the first purchase to the other card. Verify both cards' allowances and the next recommendation reflect the correction.
5. Test across a month rollover. Verify that expired offers are flagged before refresh and that the new period uses its own terms and allowance after refresh.
6. Enter a purchase amount and date, then choose a test chain whose MCC is resolved at chain level. Verify that comparison opens without an address. Repeat for a chain where the branch can change the result, including a branch without reliable data, an empty search, and a failed request. Verify that each state offers the appropriate action and preserves the purchase draft.

Record which card the app recommended, which card the shopper selected, and the cashback each eligible card would have earned. Also note whether checking and logging the purchase fit the checkout routine.
