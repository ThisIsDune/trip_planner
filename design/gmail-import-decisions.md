# Gmail import: decisions

**Status: built** on branch feature/smart-email-import.

What's been decided for making From email smarter. Newest decisions last. The sample emails are in sample_booking_emails/.

## Samples and how today's importer does

Run through `readConfirmation` with the same HTML-to-text step as gmail-import.js (2026-12-31).

| Sender | Email | Structured data | Today's result |
|---|---|---|---|
| Booking.com | Hotel, Radisson Copenhagen | none | ✅ stay, dates, times, address, phone. Misses the price (DKK 3,263.49). |
| Booking.com cars | Sixt, Toronto | none | ✅ rental, places, times, GBP 28.85 |
| Ryanair | Travel Itinerary, STN→CPH | microdata `FlightReservation` (repeated per passenger, arrival IATA code blank) | 🟡 FR 2618, date, times. Misses the route and GBP 203.46. |
| FlixBus | Booking Confirmation, Stratford→Gatwick | JSON-LD `BusReservation`, complete | ❌ reference only |
| Air Canada | London–Toronto, AC855 + PDF itinerary | none | ❌ read as a train, no flight, route or times |
| Vueling | SEZ1SC BCN-GRX, VY2016 | none | ❌ reference only (unlabelled columns, times like `20:35h`) |
| Trip.com ×2 | 2 legs each (AC793 + BR015) + PDF e-ticket and receipt | none | ❌ booking number only (`5 hr 25 mins` splits into 4 lines and pushes the arrival airport out of the itinerary reader's window) |
| Wizz Air | "Check-in contact" notice, LGW→IST | none | ❌ title "car rentals" from the nav menu. Not a confirmation: no flight number or reference. |

## Decided

1. **Three in-app layers, no LLM (user, 2026-12-31).** The first layer with an answer wins for each field, and the layers fill each other's gaps.
   1. **Structured data:** schema.org JSON-LD and microdata (`FlightReservation`, `BusReservation`, `LodgingReservation`, `RentalCarReservation`, …). Copies repeated per passenger are merged into one.
   2. **Per-sender readers**, picked by the From domain, reading the HTML document rather than flattened text so table columns stay paired. Start with Air Canada, Vueling, Trip.com, Ryanair, Booking.com, FlixBus and Wizz.
   3. **Generic fallback:** today's text rules, plus the subject line (Air Canada and Vueling put the reference, route and date there).

   Each sample becomes a test fixture with its expected booking.
2. **Buses join the Train/ferry kind (user, 2026-12-31).** The switch becomes Train / Ferry / Bus. Buses work like trains: band, travelers, personal code and ticket. Needs a migration so that kind can be `bus`, plus a bus icon.
3. **PDF attachments are offered, ticked (user, 2026-12-31).** The import review lists the email's PDFs, ticked by default, and saves them as the booking's file. Receipts and invoices start unticked.
4. **Notices that aren't confirmations are skipped (user, 2026-12-31).** The Wizz "Check-in contact" email makes no draft, and the Gmail search stays as it is.

5. **Google Calendar import comes next, as its own spec and plan (user, 2026-12-31).** It imports events the person typed in themselves (dinner, tickets) as Restaurant, Ticket or Other bookings, and events Gmail added from confirmations (flights, hotels), skipping ones already imported from email. Only the primary calendar for now, not shared or subscribed ones. It needs the read-only Calendar permission (`calendar.events.readonly`) next to today's `calendar.events.owned`, and reuses this import's readers on the event's title, time, location and description.

## Open

- Nothing.
