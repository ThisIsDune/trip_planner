# Smarter Email Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read airline, bus and booking-site confirmations from Gmail and Paste through three in-app layers. Add buses as a journey kind, and offer the email's PDFs for saving.

**Architecture:** New pure modules, no DOM so they run in Node tests:
- `email-html.js` turns HTML into visible lines and schema.org data.
- `email-structured.js` maps schema.org reservations to drafts.
- `email-senders.js` holds one reader per sender domain.
- `email-import.js` merges the layers with today's `readConfirmation` as the fallback.

`gmail-import.js` and `editors.js` call `readEmail`, and the review form adds the PDF checkboxes.

**Tech Stack:**
- Vanilla ES modules with no dependencies.
- Tests: `node:test`, run with `node --test tests/*.test.mjs`.
- Database: Supabase Postgres migrations, with pgTAP tests run by `sh scripts/test-db.sh`.

**Spec:** docs/superpowers/specs/2026-12-31-smart-email-import-design.md (decisions: design/gmail-import-decisions.md)

## Global Constraints

- **No dependencies, no build step.** Top-level `*.js` files are copied to `dist/` by scripts/build.sh. Put new browser modules at the top level, not in a subfolder.
- **The sample `.eml` files are never committed.** `design/sample_booking_emails/` is gitignored.
- **Fixtures carry no real personal data.** Replace these with fake values: names, emails, passport numbers, birth dates, card digits, PINs, ticket numbers. Keep booking references, flight and bus numbers, places, times and prices.
- **Every user-facing string goes in strings.js** as `[English, Chinese]`. Use the exact copy from the spec.
- **Bump `CACHE` in sw.js** once on this branch, because shell files change (RELEASE.md rule 7).
- **The draft shape is today's `readConfirmation` result**, plus optional `legs`, `legIndex`, `legCount` and `attachments`. Don't rename existing keys.
- **Comments follow the repo's style:** one plain sentence on why or what, with an example value in quotes.

## Review Focus

- **The same flight in microdata and in text.** The structured and sender layers must not produce two legs. Merge, don't append (Task 5: `merges a structured flight with the sender's text without doubling it`).
- **An HTML email with entities and invisible preheader characters** (`&nbsp;`, `&#8203;`, U+200C runs like Vueling's). These must not create empty or garbage lines (Task 1: `drops invisible preheader characters`).
- **Paste of a known sender's text.** Pasting the visible text of a Vueling email must give the same flight as Gmail does (Task 5: `pasted Vueling text reads the same flight`).
- **An unknown sender with no structured data** must still get today's result unchanged, so nothing regresses (Task 5: `an unknown sender falls back to readConfirmation`).
- **A PDF over 10 MB, or a receipt.** The first is never offered; the second is offered unticked (Task 6: `offers PDFs only, receipts unticked, large files left out`).

---

### Task 1: HTML lines and schema.org extraction

**Files:**
- Create: `email-html.js`
- Create: `scripts/email-lines.mjs`
- Test: `tests/email-html.test.mjs`

**Interfaces:**
- Produces:
  - `htmlLines(html: string) -> string[]`: visible text runs in document order.
    - Entities are decoded; each run is whitespace-collapsed and trimmed; empty runs are dropped.
    - The contents of `head`, `style`, `script`, `title` and comments are skipped.
    - Characters U+200B–U+200D, U+FEFF and U+00AD are removed.
    - Block and cell boundaries (`br p div tr td th li h1–h6 table`) always end a run. A run never spans two cells.
  - `jsonLd(html: string) -> object[]`: every parsed `application/ld+json` block, with top-level arrays flattened. A block that fails to parse is skipped.
  - `microdata(html: string) -> object[]`: top-level `itemscope` items as `{ '@type': 'FlightReservation', prop: value | item }`, shaped like JSON-LD so one mapper reads both.
    - `@type` is the last path segment of `itemtype`.
    - A value comes from `content`, `href` or the element's text.
    - A nested `itemscope` that has an `itemprop` becomes that prop's object.

- [ ] **Step 1: Write the failing tests** in `tests/email-html.test.mjs`:
  - `htmlLines splits cells and skips head and style`:
    `htmlLines('<html><head><title>X</title><style>a{}</style></head><body><table><tr><td>BCN</td><td>GRX</td></tr></table><p>20:35h<br>VY2016</p></body></html>')` deep-equals `['BCN', 'GRX', '20:35h', 'VY2016']`.
  - `drops invisible preheader characters`:
    `htmlLines('<div>&#8204;&nbsp;\u200c \u200c</div><div>Booking&nbsp;code</div><div>SEZ1SC</div>')` deep-equals `['Booking code', 'SEZ1SC']`.
  - `decodes entities`:
    `htmlLines('<p>Caf&eacute; &amp; Bar &#8211; &#x2192;</p>')` deep-equals `['Café & Bar – →']`.
  - `jsonLd reads BusReservation blocks and skips broken ones`: given two script blocks, one `[{"@type":"BusReservation","reservationNumber":"1"}]` and one `{oops`, the result is `[{ '@type': 'BusReservation', reservationNumber: '1' }]`.
  - `microdata nests items like JSON-LD`: a trimmed copy of Ryanair's markup (one `FlightReservation`, with `reservationNumber` Q1KJ7Z, `reservationFor` → `Flight` `flightNumber` 2618, `airline.iataCode` FR, `departureAirport.iataCode` STN, `departureTime` `2026-07-17T06:20:00`, and an `arrivalAirport` with an empty `iataCode`) gives `result[0].reservationFor.departureAirport.iataCode === 'STN'` and `result[0].reservationFor.arrivalAirport.iataCode === ''`.

- [ ] **Step 2: Run** `node --test tests/email-html.test.mjs`. Expected: FAIL, cannot find module `../email-html.js`.

- [ ] **Step 3: Implement `email-html.js`** as a single-pass tokenizer: a regex over `<!--…-->`, tags and text, with a stack for skipped elements. Decode named entities with a small table (`nbsp amp lt gt quot apos eacute egrave agrave uuml ouml auml szlig ndash mdash rarr hellip`) plus numeric ones. For microdata, keep a stack of open `itemscope` elements by tag depth. `<meta>` and `<link>` are void.

- [ ] **Step 4: Write `scripts/email-lines.mjs <file.eml>`.** It prints `From:` and `Subject:`, then `htmlLines` of the first `text/html` part, one per line. Decode MIME by hand: multipart boundaries, `base64` and `quoted-printable`, and the `utf-8` charset. This is a dev tool and has no test. Check it by hand: `node scripts/email-lines.mjs "design/sample_booking_emails/Your booking confirmation - SEZ1SC BCN-GRX 11 October.eml"` prints lines including `SEZ1SC`, `BCN`, `GRX`, `20:35h` and `VY2016`.

- [ ] **Step 5: Run** `node --test tests/*.test.mjs`. Expected: all pass.

- [ ] **Step 6: Commit:** `git add email-html.js scripts/email-lines.mjs tests/email-html.test.mjs && git commit -m "Read an email's visible lines and schema.org data"`

---

### Task 2: Bus as a journey kind

**Files:**
- Create: `supabase/migrations/20270109120000_bus_kind.sql`
- Modify: `supabase/tests/database/booking_kinds.test.sql`
- Modify: `travelers.js:5` (`JOURNEYS`)
- Modify: `booking-kinds.js` (`kindOf`, `columnsFor`, `tileOf`, `PATHS`)
- Modify: `editors.js:497-524, 646-651` (rail switch and labels)
- Modify: `screens/itinerary.js:102` (band emoji)
- Modify: `plan.js:133` (upper-case bus numbers)
- Modify: `strings.js`
- Test: `tests/booking-kinds.test.mjs`, `tests/travelers.test.mjs`, `tests/plan.test.mjs`

**Interfaces:**
- Produces:
  - `kind: 'bus'` is a journey: `isJourney({ kind: 'bus' }) === true`.
  - `columnsFor('rail', 'bus')` returns `{ category: 'transport', kind: 'bus' }`.
  - `kindOf({ kind: 'bus' })` returns `'rail'`.
  - `tileOf({ kind: 'bus', category: 'transport' })` returns `{ icon: 'bus', tone: 'transport' }`.

- [ ] **Step 1: Write the failing JS tests:**
  - `booking-kinds.test.mjs`, `a bus is a rail-kind journey with its own icon`: the three `booking-kinds.js` results listed under Interfaces, plus `bookingIcon('bus')` differs from `bookingIcon('train')`.
  - `travelers.test.mjs`, `isJourney counts buses`.
  - `plan.test.mjs`, `bookingRow upper-cases a bus number`: `bookingRow({ kind: 'bus', number: 'uk 066', category: 'transport', title: 'x' }).service_number === 'UK 066'`. Check the column name for the number in `bookingRow` first; it is the one `plan.js:133` fills.

- [ ] **Step 2: Run** `node --test tests/*.test.mjs`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement the JS:**
  - `JOURNEYS = ['flight', 'train', 'ferry', 'bus']`.
  - `booking-kinds.js` handles `bus` everywhere it handles `ferry`.
  - `PATHS.bus` is a 24×24 stroke icon: a bus body with windows and two wheels.
  - The `editors.js` switch iterates `['train', 'ferry', 'bus']`. The bus option swaps in the `busNumber`, `fromStop`, `toStop` and `who_bus` labels, the same way the ferry option swaps in its own.
  - The band line uses `🚌` for buses.
  - `plan.js:133` upper-cases `bus` numbers as it does `train`.
- [ ] **Step 4: Add the strings:**
  - `kindBus: ['Bus','巴士']`
  - `busNumber: ['Bus number','班次']`
  - `fromStop: ['From stop','出发站']`
  - `toStop: ['To stop','到达站']`
  - `who_bus: ['Who’s on this bus','谁乘坐这趟巴士']`
  - Change `kindTile_rail` to `['Train/ferry/bus','火车/渡轮/巴士']`.
  - Add a `newKind_`/`editKind_` title variant or another per-rail key only where the ferry has one. Grep `ferry` in strings.js to find them.

- [ ] **Step 5: Run** `node --test tests/*.test.mjs`. Expected: all pass.

- [ ] **Step 6: Write the migration** `20270109120000_bus_kind.sql`, additive. It should:
  1. Drop the `booking_kind` constraint and re-add it with `kind in ('flight', 'train', 'ferry', 'bus', 'car_rental')`.
  2. `create or replace` `public.can_delete_booking`, copied from `20270108120000_booking_delete_by_traveler.sql` with `'bus'` added to the journey list.
  3. `create or replace` `public.member_removed`, copied from `20270103120000_booking_travelers.sql:187-197` with `'bus'` added.

  Keep each function's security definer and search_path exactly as they are.

- [ ] **Step 7: Add DB checks** to `booking_kinds.test.sql`, before `finish()`:
  - `lives_ok`: an editor saves a bus (`kind 'bus'`, category transport, service number `UK066`).
  - `throws_ok '23514'`: kind `'tram'` is refused.
  - `ok(public.can_delete_booking(<the bus>))` for the organizer. They aren't on it, but the organizer rule applies to journeys.

- [ ] **Step 8: Run** `SUPABASE_YES=1 sh scripts/test-db.sh supabase/tests/database/booking_kinds.test.sql`. Expected: FAIL on the bus insert, because the migration isn't applied yet. Then ask the user before running `supabase db push --remote`: it changes the production schema (RELEASE.md). After they approve and the push runs, run the full `SUPABASE_YES=1 sh scripts/test-db.sh`. Expected: every file reports `failed=0`.

- [ ] **Step 9: Commit:** `git add -A supabase travelers.js booking-kinds.js editors.js screens/itinerary.js plan.js strings.js tests && git commit -m "Add buses to the Train/ferry kind"`

---

### Task 3: Structured-data layer

**Files:**
- Create: `email-structured.js`
- Create: `tests/fixtures/emails/ryanair.html`, `tests/fixtures/emails/flixbus.html`
- Test: `tests/email-structured.test.mjs`

**Interfaces:**
- Consumes: `jsonLd`, `microdata` (Task 1).
- Produces: `structuredDrafts(html: string) -> Draft[]`, one draft per distinct journey or stay. Each draft has only the fields the markup gives:
  - `provider`: the airline, bus company or hotel name.
  - `reference`, `kind`, `category`, `number`.
  - `from` and `to`: the IATA code for flights, the stop or station name otherwise.
  - `date`, `startTime`, `endDate`, `endTime`: from the ISO local part, ignoring any offset.
  - A flight's `number` is `airline.iataCode + ' ' + flightNumber`. A bus's is `busNumber` as given.
  - A stay gives `title`, `date` and `endDate` (checkin/checkout) and `address`.
  - A car rental gives `date`, `endDate`, `from`, `to` and `provider`.
  - Reservations repeated per passenger (same reference, number and departure time) count once.

- [ ] **Step 1: Create the fixtures.** Copy only the schema.org markup from the samples into each fixture.
  - Ryanair: both passengers' `FlightReservation` blocks, with names replaced by `Test Traveler One` and `Test Traveler Two`.
  - FlixBus: the JSON-LD script, with `underName` as `Test Traveler` / `traveler@example.test` and `ticketToken` as `https://example.test/ticket`.

  Wrap each in `<html><body>…</body></html>`.
- [ ] **Step 2: Write the failing tests:**
  - `Ryanair microdata gives one flight for two passengers`: `structuredDrafts(ryanair)` deep-equals `[{ provider: 'Ryanair', reference: 'Q1KJ7Z', kind: 'flight', category: 'transport', number: 'FR 2618', from: 'STN', to: '', date: '2026-07-17', startTime: '06:20', endDate: '2026-07-17', endTime: '09:05' }]`.
  - `FlixBus JSON-LD gives a bus`: deep-equals `[{ provider: 'Flix', reference: '3419587985', kind: 'bus', category: 'transport', number: 'UK066', from: 'London Stratford - Montfichet Road', to: 'Gatwick Airport (North Terminal)', date: '2026-12-06', startTime: '08:25', endDate: '2026-12-06', endTime: '09:30' }]`. The `busName` "Brighton Railway Station…" is not used.
  - `no markup gives no drafts`: `structuredDrafts('<p>hi</p>')` deep-equals `[]`.
  - `a LodgingReservation gives a stay`: an inline JSON-LD with `reservationNumber` `X1`, `reservationFor.name` `Test Inn`, `checkinTime` `2027-01-23T15:00:00`, `checkoutTime` `2027-01-25T11:00:00` and an address. Assert `{ category: 'stay', title: 'Test Inn', date: '2027-01-23', startTime: '15:00', endDate: '2027-01-25', endTime: '11:00' }` plus `reference` and `address`.
- [ ] **Step 3: Run** `node --test tests/email-structured.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 4: Implement** `structuredDrafts` in `email-structured.js`. Trim string values; "Copenhagen " is trimmed to "Copenhagen".
- [ ] **Step 5: Run** `node --test tests/*.test.mjs`. Expected: all pass.
- [ ] **Step 6: Commit:** `git add email-structured.js tests/email-structured.test.mjs tests/fixtures/emails && git commit -m "Read schema.org reservations from booking emails"`

---

### Task 4: Sender readers

**Files:**
- Create: `email-senders.js`
- Create: `tests/fixtures/emails/aircanada.txt`, `vueling.txt`, `tripcom-9863.txt`, `tripcom-9937.txt`, `ryanair.txt`, `wizz-notice.txt`
- Modify: `import-booking.js`: export `priceFields` and `parseDate`
- Test: `tests/email-senders.test.mjs`

**Interfaces:**
- Consumes: `airportIn` (airports.js), `parseDate`, and `priceFields(price: string, currency: string) -> { cost: number|null, foreignPrice: string }`. Extract `priceFields` from `read()`'s existing price code in import-booking.js unchanged, and have `read()` call it.
- Produces: `readSender(from: string, lines: string[], subject: string, currency: string) -> Partial<Draft> | { notice: true } | null`. The sender is matched on the domain of the address in `from`.
  - The `legs` form, for itineraries: `{ provider, legs: [Partial<Draft>, …] }`. Each leg carries its own `number`, `from`, `to`, `date`, `startTime`, `endDate`, `endTime` and `reference`.
  - `null`: unknown sender, or a template this reader doesn't recognize.

Readers:

| Domain | Anchors and reading |
|---|---|
| `aircanada.ca` | The reference is the line after `Booking reference`. The flight block follows `Depart`: date line `Mon 16 Mar, 2026` (parse with the comma removed), then city, IATA, time for the departure, and the same for the arrival. The flight number is the first line matching `/^AC\s?\d{1,4}$/`. The price is the `CA $…` after `GRAND TOTAL` (normalize `CA $` to `CAD`). Points lines are ignored. |
| `vueling.com` | The reference is the line after `Booking code`. After `Outbound`/`Return` comes the date line, then two lines that are both IATA codes (from, to), two `HH:MMh` times, and a `VY\d+` number. Each Outbound/Return block is a leg. |
| `trip.com` | After `Flight Info`, each flight is a departure time, an airport line, an airline line and a number line `[A-Z0-9]{2}\d{1,4}`. Skip duration tokens (`\d+`, `hr`, `mins`, `Transfer:`), then read the arrival time, an optional `Mon D, YYYY` date, and the arrival airport (`airportIn`). The first flight's date is the full date line after `Flight Info`; later flights take the previous arrival date. The references are the lines after each `Airline Booking Reference`, one per flight when the counts match, otherwise the first for all. Always return the `legs` form. |
| `ryanair.com` | The reference is the line after `Reservation:`. `to` is the IATA code in the second `(XXX)` line. The price is the `\d+\.\d{2} [A-Z]{3}` line after `Total price of your trip`. |
| `wizzair.com` | A subject of `Check-in contact` returns `{ notice: true }`. |

- [ ] **Step 1: Create the `.txt` fixtures** with `node scripts/email-lines.mjs <sample>`.
  - Trim each to the lines from the reference to the end of the price, or, for Trip.com, to `Baggage Allowance`.
  - Redact: passenger names become `TEST TRAVELER`, passport `X0000000`, birth date `January 1, 1990`, ticket numbers `000-0000000000`, card `0000`, PIN `0000`.
  - The first two lines stay `From: …` and `Subject: …`.
- [ ] **Step 2: Write the failing tests.** Load each fixture with a helper that splits off the From and Subject lines. Assert the values in the spec's "Expected results" table:
  - `Air Canada`: `{ provider: 'Air Canada', reference: 'C3RTDX', kind: 'flight', number: 'AC 855', from: 'LHR', to: 'YYZ', date: '2026-03-16', startTime: '11:10', endDate: '2026-03-16', endTime: '15:20', foreignPrice: 'CAD 260.50', cost: null }`, with currency EUR.
  - `Vueling`: `legs.length === 1`, and the leg is `{ number: 'VY 2016', from: 'BCN', to: 'GRX', date: '2022-10-11', startTime: '20:35', endTime: '22:10', reference: 'SEZ1SC' }`.
  - `Trip.com 9863`: two legs, as the spec table gives them (`BR 015`, end date `2023-09-24`, both refs `4E32UJ`).
  - `Trip.com 9937`: two legs, HU 7988 TPE→PEK and HU 7347 PEK→TFU, both refs `MHBZMZ`.
  - `Ryanair`: `{ reference: 'Q1KJ7Z', to: 'CPH', foreignPrice: 'GBP 203.46' }`.
  - `Wizz notice`: deep-equals `{ notice: true }`.
  - `unknown sender`: `readSender('a@example.test', ['x'], 'y', 'EUR') === null`.
- [ ] **Step 3: Run** `node --test tests/email-senders.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** `email-senders.js` as a table `{ domain: RegExp, read(lines, subject, currency) }`. Export `parseDate` from import-booking.js and extract `priceFields`.
- [ ] **Step 5: Run** `node --test tests/*.test.mjs`. Expected: all pass, including the existing import-booking tests (proof that `priceFields` behaves the same).
- [ ] **Step 6: Commit:** `git add email-senders.js import-booking.js tests && git commit -m "Read Air Canada, Vueling, Trip.com, Ryanair and Wizz emails"`

---

### Task 5: `readEmail`: merge the layers

**Files:**
- Create: `email-import.js`
- Create: `tests/fixtures/emails/booking-hotel.txt` (redacted lines of the Radisson sample, for the DKK price)
- Modify: `import-booking.js`: the price label value may be on a later line. "Total Price" followed by blank cells, then `DKK 3,263.49`, must give `foreignPrice: 'DKK 3,263.49'`.
- Modify: `editors.js:282` (Paste uses `readEmail({ text })`)
- Test: `tests/email-import.test.mjs`

**Interfaces:**
- Consumes: `structuredDrafts` (Task 3), `readSender` (Task 4), `readConfirmation`, `journeyTitle`.
- Produces: `readEmail({ from = '', subject = '', html = '', text = '', attachments = [] }, currency, trip = null) -> Draft | null`.
  - **Lines:** `htmlLines(html)` when there is HTML. Otherwise the text's lines, with `From:` and `Subject:` read from its first lines when `from` and `subject` are empty.
  - **Fallback text:** `'From: ' + from + '\nSubject: ' + subject + '\n' + text`, passed to `readConfirmation(…, currency, trip)`.
  - **Merging:** for each field, structured, then sender, then fallback; the first non-empty value wins.
  - **Legs:** a sender `legs` list wins over structured drafts, and those win over the fallback's legs. Each leg is filled from the top-level merge for the fields it lacks: provider, reference, cost and foreignPrice.
  - **Shape of the result:** the first leg, with `legs` holding the rest and `legIndex`/`legCount` set as `readConfirmation` sets them today. Journey titles come from `journeyTitle`. `attachments` is passed through on the first leg only.
  - **Notices:** returns `null` when the sender says notice.

- [ ] **Step 1: Write the failing tests:**
  - `merges a structured flight with the sender's text without doubling it`: Ryanair's html fixture as `html`, plus the lines of `ryanair.txt` as `text`, from `Itinerary@ryanair.com`. The result has `number: 'FR 2618'`, `from: 'STN'`, `to: 'CPH'`, `foreignPrice: 'GBP 203.46'`, `reference: 'Q1KJ7Z'`, and no `legs` (or an empty list).
  - `FlixBus is a bus`: from the flixbus html fixture, `kind: 'bus'`, `number: 'UK066'`, `title: journeyTitle({ number: 'UK066', to: 'Gatwick Airport (North Terminal)' })`.
  - `Trip.com gives two legs with airline references`: for `tripcom-9863.txt` as text, `legCount === 2`, `legs[0].number === 'BR 015'` and `reference === '4E32UJ'`. This is not the Trip.com booking number 26256276700.
  - `pasted Vueling text reads the same flight`: `readEmail({ text: <vueling.txt contents> }, 'EUR')` has `number: 'VY 2016'`, `from: 'BCN'` and `startTime: '20:35'`.
  - `a notice gives null`: the wizz fixture gives `null`.
  - `an unknown sender falls back to readConfirmation`: for the `gmail` text constant copied from tests/import-booking.test.mjs, `readEmail({ text: gmail }, 'CAD')` deep-equals `readConfirmation(gmail, 'CAD')`.
  - `Booking.com hotel price in another currency`: `booking-hotel.txt` gives `foreignPrice: 'DKK 3,263.49'`.
  - `attachments ride on the first leg only`.
- [ ] **Step 2: Run** `node --test tests/email-import.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `email-import.js` and the multi-line price fix in import-booking.js. Switch the Paste submit in editors.js to `readEmail({ text }, trip.currency, trip) ?? {}`. The existing `importNothingFound` message then covers both a notice and an empty read.
- [ ] **Step 4: Run** `node --test tests/*.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit:** `git add email-import.js import-booking.js editors.js tests && git commit -m "Merge structured, sender and text reads of a booking email"`

---

### Task 6: Gmail: HTML, notices and PDF attachments

**Files:**
- Modify: `gmail-import.js:107-141` (`bodyParts`, `matchingConfirmation`), plus a new `fetchAttachment`
- Modify: `email-import.js`: add `offeredFiles(payload)`
- Test: `tests/gmail-import.test.mjs`, `tests/email-import.test.mjs`

**Interfaces:**
- Consumes: `readEmail` (Task 5).
- Produces:
  - `offeredFiles(parts: { filename, mimeType, body: { attachmentId, size } }[], messageId: string) -> { name, messageId, attachmentId, size, offer }[]`: PDFs only, under `maxFileBytes`, with `offer = !/receipt|invoice|rechnung|facture|发票|收据/i.test(name)`.
  - `fetchAttachment(messageId: string, attachmentId: string, signal?) -> Promise<Blob>` in gmail-import.js. It GETs `baseURL/{messageId}/attachments/{attachmentId}` and decodes the base64url `data` into an `application/pdf` Blob. Errors are the same as `request()`, plus `gmailAttachmentFailed`.
  - `searchGmail` results keep the shape `{ subject, from, draft }`. The draft now comes from `readEmail({ from, subject, html, text, attachments: offeredFiles(…) }, …)`. `text` is today's plain text, or `htmlText(html)` when there's none.
  - A message is listed only when `draft && (draft.reference || draft.legs?.length) && inTripWindow(draft, trip)`.

- [ ] **Step 1: Write the failing tests:**
  - `offers PDFs only, receipts unticked, large files left out`. Input parts:
    - `Itinerary.pdf` (application/pdf, 117428)
    - `E-receipt.pdf` (application/pdf, 115219)
    - `Boarding-Pass.png` (image/png)
    - `Huge.pdf` (11 MB)
    - an inline `text/html` part

    Result: two entries, `Itinerary.pdf` with `offer: true` and `E-receipt.pdf` with `offer: false`.
  - In gmail-import.test.mjs, `lists an HTML-only confirmation with its PDF`. Mock a `full` message:
    - `multipart/mixed` with a `text/html` part containing the flixbus JSON-LD (dates moved into the test trip's window);
    - a PDF part `{ filename: 'Boarding-Pass.pdf', mimeType: 'application/pdf', body: { attachmentId: 'att1', size: 1000 } }`.

    Expect one message with `draft.kind === 'bus'`, and `draft.attachments[0]` equal to `{ name: 'Boarding-Pass.pdf', messageId: <id>, attachmentId: 'att1', size: 1000, offer: true }`. The HTML-to-text step needs `document`, so either use the JSON-LD path, which never calls `htmlText`, or have `matchingConfirmation` call `htmlText` only when `globalThis.document` exists.
  - `skips a title-only result`: a message whose body is only `Hotel name: Example Inn` with dates in the trip window is not listed.
  - `fetchAttachment decodes the PDF`: a mocked response `{ data: Buffer.from('%PDF-1.4').toString('base64url') }` gives a Blob whose text is `'%PDF-1.4'`.
- [ ] **Step 2: Run** `node --test tests/gmail-import.test.mjs tests/email-import.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Also update the existing first test in gmail-import.test.mjs only if the reference rule changes its expectations. Its bodies all have `Confirmation number: TEST1234`, so it should pass unchanged.
- [ ] **Step 4: Run** `node --test tests/*.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit:** `git add gmail-import.js email-import.js tests && git commit -m "Gmail import reads HTML confirmations and lists their PDFs"`

---

### Task 7: "Files from the email" in the review form

**Files:**
- Modify: `editors.js`. In `bookingForm`, near the `booked` fields (around line 547), render the checkboxes when `draft?.attachments?.length`. In the save handler (around line 563), fetch the ticked files and add them to `added`.
- Modify: `strings.js`
- Modify: `sw.js` (bump `CACHE`)
- Modify: `design/gmail-import-decisions.md` (add Status: built)

**Interfaces:**
- Consumes: `fetchAttachment` (Task 6), `prepareFile` (files.js).

- [ ] **Step 1: Add the strings:**
  - `emailFiles: ['Files from the email','邮件中的文件']`
  - `gmailAttachmentFailed: ['Couldn’t get the file from Gmail. Untick it or try again.','无法从 Gmail 获取文件。请取消勾选或重试。']`
- [ ] **Step 2: Implement the checkboxes.** Inside `<div data-booked-only>`, render a `<fieldset>` with the legend `t('emailFiles')` and one `<label class="check"><input type="checkbox" name="email-file" value="{index}" {checked if offer}> {e(name)}</label>` per attachment.
- [ ] **Step 3: Implement the save.** In the save handler, for each checked `email-file`: call `fetchAttachment(messageId, attachmentId)`, wrap it as `new File([blob], name, { type: 'application/pdf' })`, and push `await prepareFile(file)` onto `added`. On any failure, throw `new Error('gmailAttachmentFailed')`; the form shows strings.js keys as errors. The multi-leg follow-up (`draft.legs`) already gets legs without `attachments`, per Task 5.
- [ ] **Step 4: Bump `CACHE`** in sw.js by one, and add `**Status: built** on branch feature/smart-email-import.` to the decisions doc.
- [ ] **Step 5: Run** `node --test tests/*.test.mjs && sh scripts/build.sh`. Expected: all pass, and `Built N files into dist/`.
- [ ] **Step 6: Check by hand** on the branch preview (`https://feature-smart-email-import.trip-manager-9zx.pages.dev`). In a TEST trip covering 2026-12-06, run Import, then Gmail, then the FlixBus email. Expect:
  - the Train/ferry/bus form with Bus selected and UK066;
  - "Files from the email" with the boarding pass ticked;
  - after Save, the booking shows the PDF.

  Delete the TEST trip afterwards.
- [ ] **Step 7: Commit:** `git add editors.js strings.js sw.js design/gmail-import-decisions.md && git commit -m "Offer an email's PDFs when importing a booking"`
