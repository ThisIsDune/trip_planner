# Trip Manager implementation

[PLAN.md](PLAN.md) defines the first release. This document proposes the interface and engineering approach.

## Frontend design

Use the trip’s route as the strongest visual element. A slim line connects date headers and stops, with booking status and ticket actions attached to the stop they serve. Use a destination photo on the trip overview when one is available, with dates and trip text on a solid surface. Trips without a photo lead with their name and date range.

| Token | Color | Role |
| --- | --- | --- |
| Paper | `#F1F5F6` | App background |
| White | `#FFFFFF` | Forms, panels, and ticket viewer |
| Ink | `#132B3B` | Main text and navigation |
| Slate | `#4E6672` | Supporting text and dates |
| Harbor | `#006B70` | Primary actions, active navigation, booked indicator |
| Amber | `#8B4C12` | Pending bookings and budget warnings |

Use Bricolage Grotesque for English trip titles and Instrument Sans for interface text, with system sans-serif fallbacks for Simplified Chinese. Use 40–48 px desktop trip titles, 30–36 px mobile titles, 24 px section headings, 16 px controls, and 14 px metadata. Use tabular figures in the budget. Keep controls left-aligned and currency amounts right-aligned. Preserve visible focus, sufficient contrast, reduced-motion preferences, and touch targets of at least 44 px.

### Layout

```text
Desktop trip workspace
┌────────────────────────────────────────────────────────────┐
│ My Trips / Italy                     English ▾   Edit trip │
│ Italy                                Destination photo     │
│ Sep 30–Oct 14                                              │
│ Itinerary   Bookings   Budget                              │
├───────────────────────────────────┬────────────────────────┤
│ Oct 3 · Venice                    │ Bookings               │
│ ● Train to Venice   [Open ticket] │ 4 booked · 2 to book   │
│ │                                 │                        │
│ ● Hotel check-in                  │ Budget remaining       │
│                                   │ €820 of €2,400         │
└───────────────────────────────────┴────────────────────────┘

Phone itinerary
┌─────────────────────────────┐
│ ‹ My Trips       English ▾  │
│ Italy         Sep 30–Oct 14 │
│ Itinerary  Bookings  Budget │
│ Oct 3 · Venice              │
│ ● Train to Venice           │
│ │ Booked    [Open ticket]   │
│ ● Hotel check-in            │
│                    Add stop │
└─────────────────────────────┘
```

The desktop summary rail supports planning. On a phone, the itinerary takes the full width and ticket actions stay with each stop. My Trips uses a list ordered by trip dates, with **New trip** at the top and a date range for each trip. Keep itinerary days in chronological order. Give optional untimed stops a place in that order and provide explicit move controls that work with touch and keyboard.

The design uses photography to identify the trip and the route to organize work. Keep booking and budget views compact so the traveler can scan statuses and amounts. Use clear actions such as **Add booking**, **Move stop**, and **Open ticket**. Use text alongside color to convey status. In an empty state, show the action that would create the first item. On a failed save, preserve entered values and explain how to retry.

## App and storage design

Use a small static TypeScript web app served over HTTPS or localhost. Use a service worker for the app shell and IndexedDB for trip data and attachment blobs. Keep domain types and budget calculations independent of UI and storage. Version the record format and put migrations in the storage layer.

| Record | Key data and behavior |
| --- | --- |
| Trip | ID, title, dates, currency code, optional budget in minor units |
| Day | Trip ID and date stored as a calendar date, independent of time zone |
| Stop | Day ID, title, optional time and notes, and position within its day |
| Booking | Trip ID, category, status, optional cost, reference, and link to a day or a stop |
| Expense | Trip ID, description, date, category, and amount in minor units |
| Attachment | Booking ID, file name, MIME type, and blob |

Keep a stop’s booking references intact when it moves. If a stop is deleted, keep its bookings and tickets in the checklist and clear the stop link. When a booking is deleted, remove its attachments in the same transaction. Validate that links belong to the same trip.

Derive the budget from booking costs and manual expenses on every update. Show **Booking costs**, **Other expenses**, and **Remaining**. Include entered booking costs for both statuses as committed or planned costs and keep the status visible so a pending reservation is distinguishable from a booked one. When no budget has been entered, show recorded costs and offer **Set budget**. When expenses exceed the budget, show the amount over. Use the selected currency’s minor-unit precision and prompt for confirmation before changing the currency of a trip that already has costs.

Store language separately from trip currency. Use translation keys for labels, errors, empty states, and accessibility names. Use locale-aware date and currency formatting and update the document language when the traveler switches languages.

Cache the shell, translation strings, and any local fonts needed for offline use. Show offline readiness after the cache is installed. Read ticket blobs from IndexedDB. Use an image viewer for QR screenshots and offer a local open or save action for PDFs so browsers with limited embedded PDF support have a fallback. Verify Safari’s behavior before marking PDF access complete. Treat failed writes and unavailable storage as visible errors and only show success once the write completes.

## Build and verify

1. **App shell and trips.** Implement responsive navigation, language switching, trip forms, and persistence. Create two trips, reload, and verify that edits and the language choice persist.
2. **Itinerary and bookings.** Add day and stop editing, stop movement, booking categories and statuses, and links. Move a linked stop and verify the booking follows it. Edit one trip and check that the other is unaffected.
3. **Budget.** Add the budget, expense forms, and derived totals. Edit and delete a booking cost and an expense. Verify each total, including zero, overspending, and different currencies across trips.
4. **Offline tickets.** Add file upload, local viewing, and shell caching. Save a PDF and a QR image, disable the network, close and reopen the app, and open both files from Bookings and Itinerary. Repeat on mobile Safari.
5. **Interface review.** Review screenshots at phone and desktop widths in English and Simplified Chinese. Check for wrapping, clipping, focus order, and touch target size. Exercise the main flows with keyboard input and verify that color is never the only status indicator.
