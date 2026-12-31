# Smarter email import: design

Decisions: design/gmail-import-decisions.md. Samples (local only, gitignored, real personal data): design/sample_booking_emails/.

## Goal

From email (Gmail search and Paste) should read the confirmations people actually get: airlines with no labels, schema.org markup, multi-flight itineraries and buses. It should also offer the email's PDF ticket for saving. Everything runs in the browser. No email content leaves the app.

## Reading an email: three layers

`readEmail(email, currency, trip)` takes `{ from, subject, html, text, attachments }` and returns a draft (today's `readConfirmation` shape, plus `legs` and `attachments`), or `null` for an email that isn't a confirmation.

1. **Structured data.** schema.org JSON-LD (`<script type="application/ld+json">`) and microdata (`itemscope`/`itemprop`) in the HTML. Supported types:
   - `FlightReservation` becomes a flight.
   - `BusReservation` becomes a bus.
   - `TrainReservation` becomes a train.
   - `LodgingReservation` becomes a stay.
   - `RentalCarReservation` becomes a car rental.

   Reservations that repeat per passenger (same reservation number, service number and departure time) count once. Two or more different journeys become legs.
2. **Sender readers.** These are picked by the From address's domain. Each one reads the email's visible lines in order. The lines come from the HTML (`htmlLines`) or, for Paste, from the pasted text's lines. Each reader anchors on the strings its sender's template always prints. A reader returns `{ notice: true }` for a template that isn't a confirmation (the Wizz "Check-in contact" email), and `null` for a template it doesn't know.
3. **Generic fallback.** Today's `readConfirmation` on the flattened text, which already includes the subject line.

**Merging.** For each field, the first non-empty value in layer order wins. Layer 1's fields are the most reliable, but they can be blank. For example, Ryanair's arrival airport code is empty, so `to` comes from layer 2. `legs` comes from the first layer that has more than one journey.

**Notices.** If any layer says notice, `readEmail` returns `null`. A Gmail result also needs a reference, or a structured reservation, to be listed. A draft with only a title is no longer enough.

## Buses

Bus becomes the third option of the Train/ferry kind: `kind = 'bus'`, category transport.

- **Bookings tab:** the tile is labelled "Train/ferry/bus" ("火车/渡轮/巴士").
- **Form:** the switch reads Train / Ferry / Bus. The bus form asks for "Bus number" ("班次"), "From stop" / "To stop" ("出发站" / "到达站") and "Who's on this bus" ("谁乘坐这趟巴士").
- **Behaviour:** buses are journeys, like trains. They show in the band as "🚌 Arrives:", and they get travelers, a personal code and ticket, and the Remove me / delete rules. Bus numbers are upper-cased.
- **Look:** buses get their own icon, in transport blue.
- **Database:** a migration allows `kind = 'bus'` and adds bus to every SQL journey list (`can_delete_booking`, `member_removed`).

## PDF attachments

A Gmail draft lists the email's PDF attachments: `attachments: [{ name, messageId, attachmentId, size, offer }]`.

- **Which files:** PDFs only, from a part with a filename and either `application/pdf` or a `.pdf` name. Inline images are left out. So is any file over the app's 10 MB limit.
- **Ticked by default:** `offer` is false when the name looks like a receipt or invoice (`/receipt|invoice|rechnung|facture|发票|收据/i`), and true otherwise.
- **The review form:** shows a "Files from the email" checkbox list with each name. On Save, the ticked files are fetched from Gmail, passed through `prepareFile`, and saved with the booking's other added files. On a shared journey that makes them the saver's personal ticket, as today.
- **More than one leg:** only the first leg's form offers the files, since they cover the whole itinerary.
- **Fetch failure:** if fetching fails, Save stops with "Couldn't get the file from Gmail. Untick it or try again." ("无法从 Gmail 获取文件。请取消勾选或重试。").

## Expected results for the samples

The trip currency is EUR unless stated. Times are local.

| Sample | Draft |
|---|---|
| Air Canada | flight AC 855, LHR → YYZ, 2026-03-16 11:10 → 15:20 (end 2026-03-16), ref C3RTDX, provider Air Canada, foreignPrice `CAD 260.50` (the points are ignored), Itinerary PDF offered |
| Vueling | flight VY 2016, BCN → GRX, 2022-10-11 20:35 → 22:10, ref SEZ1SC, provider Vueling Airlines |
| Trip.com PIN 9863 | legs: AC 793 YYZ → LAX 2023-09-22 18:30 → 20:55 (end 09-22), then BR 015 LAX → TPE 2023-09-23 00:50 → 2023-09-24 05:45. Ref 4E32UJ on both. Itinerary.pdf offered, E-receipt.pdf unticked. |
| Trip.com PIN 9937 | legs: HU 7988 TPE → PEK 2023-09-29 13:15 → 16:35, then HU 7347 PEK → TFU 2023-09-29 19:55 → 23:10. Ref MHBZMZ on both. |
| Ryanair | flight FR 2618, STN → CPH, 2026-07-17 06:20 → 09:05, ref Q1KJ7Z, foreignPrice `GBP 203.46`. One booking, not one per passenger. |
| FlixBus | bus UK066, London Stratford - Montfichet Road → Gatwick Airport (North Terminal), 2026-12-06 08:25 → 09:30, ref 3419587985, provider Flix, boarding pass PDF offered |
| Booking.com hotel | today's result plus foreignPrice `DKK 3,263.49` |
| Booking.com car (Sixt) | today's result, unchanged |
| Wizz "Check-in contact" | `null` (a notice) |

## Tests and fixtures

The samples hold real personal data and the repo is public, so they are never committed. Each sample gets a redacted fixture in `tests/fixtures/emails/`:
- a `.txt` holding the lines the sender reader sees;
- for the samples with structured data, a `.html` snippet with just the schema.org markup.

Names, emails, passport numbers, birth dates, card digits, PINs and ticket numbers are replaced with fake values. Booking references, flights, places, times and prices stay, because the tests check them. `scripts/email-lines.mjs <file.eml>` prints an email's lines, which is how a fixture (or a new sender) starts.

## Not in scope

- An LLM reader.
- Reading the PDFs' contents.
- Booking changes and cancellations.
- Widening the Gmail search.
