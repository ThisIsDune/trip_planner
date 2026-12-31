# Trip Manager: Implementation Specification

| | |
| --- | --- |
| **Scope** | First release, as defined in [PLAN.md](PLAN.md) |
| **Design reference** | [Phone.html](design/Phone.html) (visual and interaction) |
| **Codebase** | This repository (the web app is at the root) |
| **Targets** | Web browsers, including Safari on iPhone |

## Contents

1. [Architecture](#1-architecture)
2. [Data model](#2-data-model)
3. [Access control and security](#3-access-control-and-security)
4. [Consistency, sync and offline](#4-consistency-sync-and-offline)
5. [Interface and navigation](#5-interface-and-navigation)
6. [Feature specifications](#6-feature-specifications)
7. [Legacy data migration](#7-legacy-data-migration)
8. [Deployment and configuration](#8-deployment-and-configuration)
9. [Implementation phases](#9-implementation-phases)
10. [Release verification](#10-release-verification)
11. [Open questions](#11-open-questions)

---

## 1. Architecture

### 1.1 Current baseline

The app at the repository root is a single-page browser app with no build step. It has:

- `app.js` with hash-based view rendering (`#trip/...`)
- `storage.js` with an IndexedDB `trip-manager` database (`trips` and `files` stores)
- `sw.js` with a versioned shell cache
- `trip-draft.js` for version 1 draft parsing
- `import-booking.js` for confirmation parsing
- `gmail-import.js` for a Google Identity Services token client
- `day-map.js` with OpenStreetMap tiles and Photon place search
- `strings.js` with English and Simplified Chinese labels
- `model.js` with minor-unit parsing and budget totals
- `server.mjs`, a development server

There are no accounts, ideas, reminders, path routes, or shared storage. Node tests cover draft, confirmation, and Gmail parsing.

| Action | Components |
| --- | --- |
| **Reuse as is** | `readTripDraft`, `readConfirmation`, Gmail search and parsing, `minorUnits` and `currencyDigits`, map projection and place search, locale strings |
| **Extend** | `app.js` views (split per screen), `storage.js` (per-account database), `sw.js` (route fallback), `server.mjs` (route fallback for deep links) |
| **Replace** | `totals`, `bookingShare` and budget views, replaced by ledger calculations. The user-pasted Gmail client ID becomes deployment configuration. |
| **Add** | Router, Supabase client, schema and policies, invites, Idea Hub, reminders, ledger, legacy export |

### 1.2 System overview

The browser talks to Supabase directly. Postgres row-level security (RLS) and a small set of Postgres functions (RPCs) enforce every rule. Gmail and Calendar both use browser token flows, so no server holds Google credentials. Cloudflare Pages serves static files only, so the first release needs no Pages Functions.

```mermaid
flowchart LR
    subgraph Browser
        UI["Web app (JS modules)"]
        IDB[("IndexedDB per account<br/>snapshots, files, staging")]
        SW["Service worker<br/>shell + static assets"]
    end
    subgraph Pages["Cloudflare Pages (one HTTPS origin)"]
        Static["Static assets + SPA fallback"]
    end
    subgraph Supabase
        Auth["Auth (Google provider)"]
        DB[("Postgres<br/>RLS + RPC functions")]
        Files[("Private Storage<br/>PDFs, QR images")]
    end
    subgraph Google
        Gmail["Gmail API"]
        Cal["Calendar API"]
    end

    UI <--> IDB
    SW --> Static
    UI -->|session| Auth
    UI -->|"PostgREST / RPC with user JWT"| DB
    UI -->|"signed upload / download"| Files
    UI -->|"token client, editor only"| Gmail
    UI -->|"token client, own events"| Cal
```

**Why this shape:**

- No server code means no Workers request quota and no runtime-compatibility spike.
- No Google refresh tokens are stored, so there's no encrypted credential store.
- Supabase's own access checks are the only authorization layer.

Every Calendar write happens while the traveler is present (**Save**, **Edit**, **Remove**, **Remind me again**). A background server would add nothing. If a later release needs server work, such as background cleanup or server-side Gmail, add Supabase Edge Functions. The client contract stays the same.

### 1.3 Design rules

- The database is authoritative for shared data. RLS is on for every table in the exposed schema.
- Single-record edits go through PostgREST with a version filter. Multi-record changes go through RPCs that run in one transaction.
- IndexedDB holds only account-scoped snapshots, file copies, and import staging.
- Shared writes require connectivity. The UI reports success only after the server acknowledges the write.
- Identity, Gmail, and Calendar are separate grants. Losing one integration does not affect the app account or trip memberships.
- Use `@supabase/supabase-js` for sessions. Vendor it as an ES module, which keeps the no-build setup.

---

## 2. Data model

### 2.1 Relationships

```mermaid
erDiagram
    Trip ||--o{ TripMember : has
    Trip ||--o{ Invite : issues
    Trip ||--o{ Stop : schedules
    Trip ||--o{ Idea : collects
    Trip ||--o{ Booking : tracks
    Trip ||--o{ Expense : records
    Trip ||--o{ Settlement : records
    Idea |o--o| Stop : "scheduled as"
    Stop |o--o{ Booking : "linked to"
    Booking ||--o{ Attachment : holds
    Booking ||--o{ BookingTraveler : "carries"
    Booking ||--o{ TravelerCode : "personal code"
    TripMember ||--o{ BookingTraveler : "is on"
    Booking ||--o{ BookingReminder : "private reminder"
    Expense ||--|{ ExpenseShare : "split into"
    Settlement |o--o| Settlement : reverses
```

### 2.2 Records and invariants

Every child table carries `trip_id`. Foreign keys are composite, for example `(trip_id, stop_id)` references `stop(trip_id, id)`. This makes the database reject references to other trips. A trigger increments `trip.revision` on any change to the trip's records.

| Record | Fields | Invariants |
| --- | --- | --- |
| `Trip` | ID, title, destination, start and end (inclusive ISO dates), default currency, optional image, revision, version | ID is stable. Revision is monotonic. Default currency only preselects new expenses. |
| `TripMember` | ID, trip, user, display name, avatar, role (`viewer`, `editor`, `organizer`), state (`active`, `removed`) | One membership per trip and user. Exactly one active organizer. Removed member IDs stay on historical ledger entries. |
| `Invite` | ID, trip, role (`viewer` or `editor`), token digest, issuer, expiry, redeemed by and at, revoked at | Single-use. The organizer creates it. Expires after 7 days. A repeat redemption by the same account returns the existing membership. |
| `Stop` | ID, trip, date, optional wall-clock time, title, city, address, optional latitude and longitude, notes, position, optional source idea, version | Date is within the trip range. Coordinates are both present or both absent and are stored only after a confirmed candidate or manual entry. Undated items are ideas, not stops. |
| `Idea` | ID, trip, title, optional city, notes, optional suggested date, address, coordinates, version | Scheduled state is derived from an active stop with this source idea. A partial unique index on `stop(source_idea_id)` allows at most one. |
| `Booking` | ID, trip, title, category (`transport`, `stay`, `attraction`, `restaurant`, `other`), status (`todo`, `booked`), sold-out reported at, optional stop link or itinerary date, reservation start and end (date and optional time), city, address, party size, confirmation code, provider, booking URL, optional opening wall time and IANA zone, notes, version, optional kind (`flight`, `train`, `ferry`, `car_rental`), service number, departure place, arrival place | A sold-out report sits alongside `todo` status. The reservation date is independent of the linked stop's date. The URL is `https` only. Flight places are three-letter IATA codes. Train stations and ferry ports are names. For journeys the reservation start and end are the departure and arrival, with their times. A car rental keeps its pick-up and return places in departure and arrival place. A stay's address, or a ticket's or table's place when it isn't a stop, is the address; the town goes in city (design/bookings-tab-decisions.md). |
| `Attachment` | ID, trip, booking, optional member (a personal file), storage key, original name, verified media type, byte size, state (`uploading`, `ready`), version | Access follows trip membership, except that a file with a member is personal: only that member, while on the booking, can read or delete it. Metadata becomes `ready` only after the storage object exists. |
| `BookingTraveler` | Booking, member | Membership of a booking. One row per member and booking. No rows means everyone on the trip (legacy bookings). Saving from the booking form on a shared trip always writes explicit rows. Readable by all trip members. |
| `TravelerCode` | Booking, member, code | A traveler's personal confirmation code, in a separate table so RLS can hide it. Readable only by its own traveler (`my_member`) while on the booking. Written only by that traveler, and only as an editor or organizer. |
| `Expense` | ID, trip, author, payer member, description (≤ 48 characters), category (`food`, `groceries`, `transport`, `stay`, `sightseeing`, `entertainment`, `shopping`, `other`; expenses from before categories are `other`), currency, amount (minor units), split method (`equal`, `exact`), version, timestamps | Amount is at least 1 minor unit and below 1,000,000 major units. The shares sum to the amount. |
| `ExpenseShare` | Expense, member, share (minor units) | One row per selected participant. Each share is nonnegative. |
| `Settlement` | ID, trip, author, sender, recipient, currency, amount, recorded time, request ID, optional `reverses` | Its own ledger entry type. Sender and recipient differ. The request ID is unique per trip. |
| `BookingReminder` | ID, trip, booking, user, calendar ID (`primary`), event ID (client-assigned), event instant, offsets (minutes), state (`requested`, `applied`, `needs_review`, `removed`), last error | Visible only to its owner. Unique per user and booking. |
| `LegacyArchive` | ID, trip, owner, storage key, created at | Visible only to the owner. |

The design adds two fields: party size ("2 guests") and reservation city, which the match review uses.

---

## 3. Access control and security

### 3.1 Role matrix

| Capability | Viewer | Editor | Organizer |
| --- | :---: | :---: | :---: |
| Read shared data, shared confirmations and tickets, and your own journey code and tickets | ✅ | ✅ | ✅ |
| Manage own calendar reminders | ✅ | ✅ | ✅ |
| Change shared content, ledger and booking outcomes | ❌ | ✅ | ✅ |
| Use Gmail import | ❌ | ✅ | ✅ |
| Manage invitations, roles and membership | ❌ | ❌ | ✅ |

The UI hides or disables actions the current role can't perform. Examples: **Attach**, **Import**, **+ Booking**, **+ Expense**, **Settle up**, **Edit order**, and **Copy invite link**. The database enforces the same rules, whatever the UI shows.

### 3.2 Request authorization

```mermaid
flowchart TD
    R["Request (table, RPC or storage object)"] --> S{"Valid Supabase JWT?"}
    S -- No --> X1["Reject: sign in"]
    S -- Yes --> M{"Active member of trip?<br/>(RLS helper)"}
    M -- No --> X2["Zero rows: recoverable 'not available' page"]
    M -- Yes --> P{"Role allows operation?"}
    P -- No --> X3["Reject: forbidden"]
    P -- Yes --> V{"Composite FKs: references in same trip?"}
    V -- No --> X4["Reject: invalid"]
    V -- Yes --> OK["Execute"]
```

- `auth_role(trip_id)` is a `SECURITY DEFINER` helper. It returns the caller's active role or null, and every policy uses it.
- Storage policies on the private `tickets` bucket parse the object path `trips/{trip_id}/{attachment_id}` and call the same helper.
- Only `create_trip`, `create_invite`, `peek_invite` and `redeem_invite` run as `SECURITY DEFINER`. `create_trip` writes the first membership, so its caller isn't a member yet. A non-member must be able to peek at and redeem an invite. All other RPCs run as the invoker.
- Column-level grants limit what clients can write. For example, `trip.revision` and `version` are set only by triggers, and the invite token digest is never readable.

### 3.3 Data boundary

| Shared with joined travelers | Never in shared responses |
| --- | --- |
| Trip records, saved confirmation fields, attachment metadata and files, roster, booking travelers | Personal journey codes and tickets of other travelers, Google access tokens (memory only), mailbox search results, raw source emails, other travelers' reminders, legacy financial archives |

Personal data for flights, trains and ferries is the exception to "shared with joined travelers". Codes live in `traveler_code` and personal files carry `attachment.member_id`. RLS (`my_member` and `on_booking`, migration `20270104120000_traveler_privacy.sql`) lets each traveler read and write only their own code and files, while on the booking. Travelers on the same journey don't see each other's. The journey details (number, places, times, travelers) are shared. A booking with no `booking_traveler` rows counts as everyone. Viewers can't write anything, their own code and files included. Only an editor or organizer on the booking writes their own personal code and files. A journey is deleted only by its sole traveler (`can_delete_booking` in the `booking_delete` policy). `set_booking_travelers` changes who is on a booking (deleting the codes and personal file rows of travelers taken off) and `leave_booking` removes only the caller, deleting the booking when nobody is left. A trigger on removing a member takes them off every booking, deletes their codes and passes, and deletes a journey left with nobody. `bookings_json` returns `kind`, `number`, `from`, `to`, `travelers`, `codes` and `files` (with `memberId`) and only the rows the caller may read. Editors who aren't on a journey can edit it but can't delete it or remove themselves.

### 3.4 Security requirements

- Only the Supabase anon key and the public OAuth client IDs ship to the browser. The service-role key is used only by migration scripts run by the maintainer.
- Render user-entered content as text, as the existing `e()` escaping does. Accept only `https:` booking URLs.
- Set a Content Security Policy in `_headers`. Allow only Supabase, Google Identity Services, the Google APIs, the OSM tile host, and Photon. Add `Referrer-Policy: no-referrer`.
- Keep trip content and invite tokens out of telemetry and logs.

---

## 4. Consistency, sync and offline

### 4.1 Mechanisms

| Concern | Mechanism |
| --- | --- |
| Snapshot freshness | `trip.revision`, bumped by trigger |
| Conflicting edits | Per-record `version`. The update filters on `version = :seen`. Zero rows updated means a conflict. |
| Multi-record changes | RPCs in one transaction: import draft, schedule idea, move stop, remove stop, save expense with shares, record settlement, redeem invite |
| Retried operations | Stable client request IDs on RPCs. A unique `(trip_id, request_id)` makes a replay return the first outcome. |
| Double scheduling | Partial unique index on the active idea-to-stop link |

### 4.2 Refresh

Refresh the active trip on route entry, on focus, on reconnect, and on a foreground poll (start at 10 seconds). Each refresh reads only `trip.revision`. Fetch the full `trip_snapshot(trip_id)` only when the revision changed. Apply newer snapshots to visible views **without closing an open editor**. Supabase Realtime can replace polling later without changing the snapshot contract.

### 4.3 Write and conflict flow

```mermaid
flowchart TD
    A["User saves"] --> B{"Online?"}
    B -- No --> C["Keep editor and input<br/>explain that saving needs a connection"]
    B -- Yes --> D["Send write with record version<br/>and request ID where applicable"]
    D --> E{"Result"}
    E -- Success --> F["Show saved, apply new revision"]
    E -- "Stale version" --> G["Show conflict and current state"]
    G --> H["User reviews preserved draft"]
    H --> A
    E -- Failure --> C
```

### 4.4 Offline cache and status

- Use one IndexedDB database per account (`trip-manager:{userId}`). Sign-out and an ended session delete the whole database. Losing access to one trip (removal or deletion) deletes that trip's copy. Keep the legacy `trip-manager` database untouched until migration is verified.
- Cache the trip list, each opened trip's snapshot, and file blobs the traveler opened or chose to **Save offline**.
- Browsers can evict storage, so compute offline readiness from what is actually present. Call `navigator.storage.persist()` the first time a ticket is saved offline. Safari may delete script-written storage for sites unused for seven days. Recheck readiness on every launch and suggest **Add to Home Screen** on iPhone.
- Phase 0 spike (2026-12-29, iPhone Safari): `navigator.storage.persist()` returned `false` in a Safari tab and `true` from a Home Screen icon. On iPhone, make **Add to Home Screen** the recommended way to keep tickets offline: offer it when a traveler first chooses **Save offline**, and call `persist()` from the Home Screen app. Treat copies saved in a Safari tab as evictable. Readiness must come from what is actually present, and **Ready offline** must never be cached as a flag. An 8-day revisit test (tab and Home Screen) is pending to measure actual eviction.

The workspace header shows one of these statuses:

| Status | Condition |
| --- | --- |
| **Ready offline** | Shell cached, snapshot current, and every file marked **Save offline** present |
| **Offline** | No connection. Showing the saved copy, with the last synced time on tap. |
| **Not ready offline** | Online, but the snapshot or a saved file is missing. Tapping shows what to open. |

---

## 5. Interface and navigation

### 5.1 Routes

Use path routes with the History API, which replaces today's hash routes. Old `#trip/...` links redirect once. Cloudflare Pages serves `index.html` for unknown paths when no `404.html` exists. `server.mjs` and `sw.js` need the same fallback, and every asset URL must become absolute (`/app.js`, not `./app.js`).

| Route | Surface |
| --- | --- |
| `/` | My trips |
| `/new`, `/new/scratch`, `/new/import` | New trip sheet over My trips |
| `/trips/:tripId/people` | Who's going sheet over My trips |
| `/trips/:tripId/itinerary?date=YYYY-MM-DD` | Itinerary |
| `/trips/:tripId/stops/:stopId` (`/move`, `/remove`) | Stop details, move, remove |
| `/trips/:tripId/map?date=` | Day map |
| `/trips/:tripId/stops/:stopId/location` | Set location |
| `/trips/:tripId/bookings?filter=all\|todo\|files` | Bookings |
| `/trips/:tripId/bookings/new`, `/bookings/:bookingId` | Booking entry, booking detail |
| `/trips/:tripId/bookings/:bookingId/import` (`/review`) | Import confirmation, review match |
| `/trips/:tripId/bookings/:bookingId/reminders` | Set reminder and booking outcomes |
| `/trips/:tripId/files/:attachmentId` | Ticket viewer |
| `/trips/:tripId/ideas?city=&day=YYYY-MM-DD\|any` | Idea Hub |
| `/trips/:tripId/ideas/new`, `/ideas/:ideaId/schedule` | Save an idea, choose a day |
| `/trips/:tripId/expenses` (`/new`, `/:expenseId`) | Expenses, add or edit expense |
| `/trips/:tripId/settle` | Settle up (`/trips/:tripId/balances`, from before the Balances tab was removed, opens Expenses) |
| `/join` | Invitation redemption |

- Routes use stable trip and record IDs. Sheets are routes, so browser back and Escape close them.
- Direct links and reloads restore the route after sign-in.
- An inaccessible trip or missing record shows a recoverable page linking to **My trips**.
- The ticket viewer's **Back** returns to the entry route (stop, day map, or a booking) and falls back to Bookings.

### 5.2 Navigation map

```mermaid
flowchart TD
    Home["My trips"] --> New["New trip sheet"]
    New --> Scratch["Start from scratch"] --> I
    New --> Imp["Import an itinerary"] --> Prev["Preview imported trip"] --> I
    Home --> People["Who's going sheet"]
    Home --> I["Itinerary"]
    I --> Map["Day map"] --> Loc["Set location"]
    I --> Stop["Stop details"] --> Move["Move / Remove"]
    I --> T["Ticket viewer"]
    I --> BD
    I --> H
    B["Bookings"] --> BD["Booking detail"]
    B --> T
    BD --> Import["Import confirmation"] --> Review["Review match"] --> BD
    BD --> Rem["Set reminder"] --> Out["Booking open / Sold out / Booked"]
    H["Idea Hub"] --> NewIdea["Save an idea"]
    H --> Choose["Choose a day"] --> I
    E["Expenses"] --> Add["Add expense"]
    E --> Bal["Balances"]
    E --> Settle["Settle up"]
```

The workspace header holds **‹ My trips** and the offline status. On phone widths, the four sections sit in a bottom bar with icons, a safe-area inset, and reserved scroll space, so no control is hidden. The selected section gets a mist pill. Wider screens widen the content column (the live screens cap it at 620 px) and keep the same route names and order.

### 5.3 Screens

**My trips**
- Header: app mark, **Trip Manager**, and a language selector (`EN` / `中文`).
- One featured card shows photo, countdown pill, title (display serif), dates and destination, **Open itinerary**, and a **Who's going** row with avatars and **+**. Below it, a "More upcoming trips" list uses thumbnail cards with the same countdown and avatars.
- Featured trip: the active trip with the earliest start date, or else the next future trip. List order: active trips by start, then future trips by ascending start, then completed trips by most recent end. Ties break by ID.
- Countdown uses calendar dates in the viewer's zone: **N days to go**, **Tomorrow**, **Today**, **In progress**, **Completed**. Only the featured trip's pill is lime.
- Trips without photography get a readable fallback card.

**Itinerary**
- Heading: trip title (display serif) and date range. A scrollable date strip keeps the selected day visible.
- On first open, select today if it's within the trip, otherwise the start date. Keep the selected day when switching tabs.
- Day context: the city of the day's stops. A transfer day shows "{from} to {to}". An empty day inherits the previous day's last city.
- Lead card (dark, lime action). The lead stop is the first stop of the day, or the next upcoming stop when viewing today:

| Day | Label | Lead content | Lime action |
| --- | --- | --- | --- |
| Lead stop has a saved ticket | `{city} / Timed entry` or `/ Train` | Time, title, "PDF/QR saved offline" | **Open ticket** |
| Lead stop has a booking, no file | `{city} / Departure` on the last day | Time, title, next stop summary | **{Booking} details** |
| Only flexible stops | `{city} / Flexible day` | Title, "Any time today", stop count | **View day map** |
| No stops, ideas for this city exist | `{city} / Open day` | "A day in {city}", idea count | **Browse ideas** (Idea Hub, city filter) |
| No stops, no ideas | `{city} / Day N` | "Your day is open" | **+ Add a stop** |

- **Booking band** (`band.js`, `screens/journey.js`): under the date strip, a short timeline in time order with the time on the left. Order is real time (UTC), not clock time: flights use their airports' zones and show the zone under the time, and a car rental at an airport uses that airport. A stay, train or ferry with no zone takes the zone of where the traveler is at that clock time, from the day's flights; when two places fit, a check-out or car return goes before the flight and anything else after landing. Wait notes use the same real minutes. Journeys are flights, trains and ferries. Band bookings are journeys plus car rentals and category `stay`. Attractions stay in the day plan. A journey shows "Departs" and "Arrives" ("Lands" for flights) with faces of its travelers, titled `{number} {arrival}`, such as `BA 2584 VCE`. Your own journey's dot is lime. A note between lines gives the wait after the first arrival. Stays show only on check-in and check-out days, cars only on pick-up and return days, and date-only bookings follow the timed ones. A day with no band booking has no band. Tapping an item opens its sheet.
- Below the card: **Day plan** with a **Day map** button. Rows show time or "Flexible" and the title. An open day shows **Saved ideas** instead, with an **Idea Hub** button, and rows link to **Choose a day**. A **Browse saved ideas** chip ends the list.
- Row targets: a stop with a ticket opens the ticket. A stop with a booking opens the booking. An unresolved stop opens **Set location**. Any other stop opens stop details.

**Journey sheet** (`screens/journey.js`): header with title and kind, then the two ends side by side (airports or stations, with times) and, for flights between airports in `airports.js`, the flight time on the line between them. Flight times are local to each airport and carry the zone's short name from `zoneLabel` in `times.js` (ET, PT, GMT/BST, CET/CEST, or an offset like GMT+9). Stays show nights and cars show rental days. Below are who is on it, your own confirmation code and ticket (open, attach, or change the code) and the actions. There is no separate Others row: **Who's on it** already lists everyone. A viewer sees their own code and ticket read-only. Someone not on the journey sees no personal rows and a link to their own. **Remove me** removes only you, shows only when others are on it too, and the booking is deleted when nobody is left. **Delete** removes the journey for everyone, with the other travelers' tickets (`booking_file_ids`), and is open to anyone on it and to the organizer. Editors not on the journey get **Edit** only. Migration `20270108120000_booking_delete_by_traveler.sql`. Edit changes number, times and places for everyone, while codes and tickets stay personal. Stays and cars keep one shared code and file. On a device trip there are no faces and no Remove me, the code is the booking's reference and the files are its own.

**Stop details, move, remove** (move and remove are in the design; stop details is a design gap, see 5.5)
- **Move** shows the current day and time, a new-day choice, and a **Ticket date** check when a linked booking has a reservation date. The card reads "Check your ticket" and offers **Keep original day**.
- **Remove** lists what goes (stop and map pin) and what stays (reservation and files), with **Cancel**.

**Day map**
- Heading: city, "{date} / Day map", **‹ Day plan**.
- The map shows numbered pins, the route in list order, and the caption "{n} mapped, {m} needs a pin".
- List rows show number, title, time or "Any time", and file state. The right-hand action is **Ticket**, **›**, or **Set location**. Unresolved numbers use a distinct accent (the design uses rust).
- **Edit order** (editors) reorders flexible stops. Timed stops sort by time. **+ Add stop**.
- **Set location** lists candidates with **Choose**, offers manual coordinates, and has **Keep unresolved**.
- If the basemap fails, show the offline card ("Map unavailable offline"), keep the list, and offer **Retry map**.

**Bookings**
- Heading summary: "{booked} of {total} booked / {n} files saved offline". **+ Booking** (editors).
- Filter chips with counts. **All** counts bookings. **To book** counts `todo`. **Booked** counts `booked`. Filters are URL-addressable. Each row shows the kind's tile, one detail line, the travelers' faces, and a To book or Saved badge (design/bookings-tab.html).
- **+ Booking** opens a grid of kinds (Flight, Train/ferry, Car rental, Stay, Ticket, Restaurant, Other, From email). Each kind has its own form, which ends with Cancel and Save. Delete is only on the booking's details sheet, and the sheet opens files but doesn't attach them.
- Featured card: the earliest `todo` booking with a future opening. It shows "Opens {date} / {time} {venue city}", the title, reservation summary, the traveler-local equivalent, and **Set reminder**.
- Row actions: **Import** (to-do), **Open PDF** / **Open QR**, **Attach** (no file). Each row has a status line ("Saved offline", "To book", "No file yet").

**Booking detail**: status, dates and city, confirmation with **Attach PDF**, check-in and check-out (or departure and arrival) with **View day**.

**Ticket viewer**: title, "Saved offline" or "Not saved offline", time and date, then the file (PDF inline where supported, otherwise **Open** / **Download**; QR image at full contrast and full width), then **Save offline**. The missing state ("No ticket saved") offers **Choose file** (editors) and **View booking**.

**Idea Hub**
- Heading with **+ Idea** and the subtitle "Save ideas before adding them to a day."
- City chips (**All cities** plus the trip's cities) and day chips (**All**, each trip day, **Any**). Both are URL-addressable and combinable.
- Cards show title, city, and suggested day or "Any day", with **Add to day**. The empty state, "No ideas for this day yet", offers **Browse all days**.
- **Save an idea**: activity, city, possible day, note, with the "Keep it tentative" explainer.
- **Choose a day**: each trip day with its context ("Arrive in Venice at 17:00", "Open day in Venice"), the suggested day preselected, and **Start time** (flexible by default). Confirm with **Add to {weekday}**.

**Expenses** (match the live screens)
- Dark **Balances** card with two columns, **Get back** (lime) and **Pay** (coral), one line per currency in each, "All settled" when every balance is zero, and a lime **Settle up →**.
- One screen, no tabs. Under the card, **Who paid** has one row per traveler who paid something: avatar, name, what they paid in each currency (trip currency first, "840 EUR · 38 GBP"), and a bar with one shade per currency. Bar lengths use the static exchange rates in `rates.js` only so currencies can share a bar; a legend with "Bar lengths use rough exchange rates from {date}." shows when the trip has more than one currency. Tapping a row filters the list to that traveler's expenses (payments hide), with "Showing what {name} paid" and **Show all**; tapping it again clears the filter.
- Expense and payment rows have no avatar, since the line under the title names the payer. Instead, each expense row starts with its category tile: a soft-coloured rounded square with a line icon (`categories.js`, design/expenses-categories.html version 1); payment rows get a neutral transfer tile. Expense rows show the title, "{payer} paid {amount} · Your share {share}" (or "Not included") as bare numbers, and the expense total with its currency code on the right in plain text. The code appears once per row. Payment rows show "{from} paid {to} {amount}" and **Settled**, **Reversed**, or **Reversal**; editors get **Reverse** on a payment that hasn't been reversed.
- On the dark card, **Pay** amounts use a light red and **Get back** amounts stay lime.
- **Add expense**: description, currency (every `Intl` currency, trip default preselected), amount, **Category** (a 4 × 2 grid of tiles: Food, Groceries, Transport, Stay, Sights, Fun, Shopping, Other; required, nothing preselected on a new expense, "Choose a category." if saved without one), paid by, split (**Equally** / **Exact amounts**). Participant checkboxes show the computed share or "Excluded". Inline status shows "Select at least one traveler." or "Shares must add up to {amount}."
- **Settle up**: explanatory text, suggested transfer rows "{from} → {to} {amount} ›", and a confirm dialog: "Confirm that {from} paid {amount} to {to}." The settled state shows "Everyone is settled.", group spend, and **View expenses →**.
- Amounts are formatted as a localized number followed by the ISO code (`36 USD`). Color is always paired with text.

**Who's going** (sheet): trip name, member rows with avatar, name ("You" for self), and role (**Organizer**, **Can edit**, **Can view**). The organizer gets a row menu to change role or remove a member. The invite section has a role choice, **Copy invite link** (which turns into "✓ Link copied"), and pending links with **Revoke**.

**Sheets and editors**
- Use `<dialog>`-based sheets with a drag handle, close control, Escape and browser-back behavior, and focus restoration.
- Use explicit save or confirm buttons.
- Preserve input on failures and recoverable conflicts.

### 5.4 Visual system and localization

Semantic tokens from the preview:

| Token | Value | Use |
| --- | --- | --- |
| Paper | `#F9F9F3` | Page background |
| Ink | `#182E25` | Body text |
| Evergreen | `#19533A` | Primary buttons, selected chips, links |
| Deep green | `#143E30` | Lead and summary cards |
| Lime | `#D7F47C` | Card actions, featured countdown, balance figures |
| Mist | `#E5EDE2` | Secondary buttons, unselected chips, selected tab |
| Muted text | `#53665C` | Secondary lines |
| Divider | `#D8DED4` | Row and header borders |
| Field border | `#BDCFC5` | Inputs |
| Focus | `#84BA3C` | 3 px focus outline |

- Typography: Inter (the preview embeds it) for UI. A serif display face (Playfair-style) for **My trips** and trip titles. Use readable Simplified Chinese fallbacks (`PingFang SC`, `Noto Sans SC`).
- Radii: 32 px pills, 21 to 24 px cards and sheets, 12 px fields.
- Tabular figures, visible focus, 44 px minimum targets, 16 px input text (prevents iOS zoom).
- Layouts must fit long names and amounts. Amounts wrap with `overflow-wrap: anywhere`.
- Times are 12-hour everywhere, such as `3pm` and `10:30am`, dropping minutes on the hour in English. `clockText` in `times.js` formats them, `formatTime` in `ui.js` delegates to it, and Chinese uses `Intl` with `hour12: true`. Journey times are local to each airport.
- Store the locale per device. Format dates and numbers through `Intl`. Keep using `strings.js`.

### 5.5 Deviations from the preview and design gaps

| Item | Decision |
| --- | --- |
| **Budget** tab and budget screens (preview images 13–16) | Retired. Use the live Expenses screens and the **Expenses** label. |
| **Preview alert** on Reminders set | Replaced by **Open in calendar** and **Remove from calendar** |
| "Paste confirmation · Works offline" | Copy becomes "Review offline, save when online" |
| "Going" role labels in Who's going | Replaced by **Can view** / **Can edit**, plus role and invite controls |
| Ticket viewer "Back to bookings" | Back returns to the entry point |
| "Release reminders stopped" | Applies to the reporting traveler's own events (6.7) |

These screens aren't in the design. Build them from existing patterns: the field-row list, the dark explainer card, and the full-width primary button.

- Sign-in and **Join trip** pages
- Stop details and add/edit stop
- Manual booking entry
- Edit expense and payment reversal
- Conflict notice
- Not-available page
- Legacy import

---

## 6. Feature specifications

### 6.1 Sign-in and account connections

| Grant | Scopes | Setup | Behavior |
| --- | --- | --- | --- |
| **Sign in with Google** | `openid`, `email`, `profile` | Supabase Google provider. Register Supabase's callback in Google Cloud and allowlist the exact app return URLs in Supabase. | Membership maps to the stable Supabase user ID. |
| **Connect Gmail** | `gmail.readonly` | Enable the Gmail API. Add the deployed origin to the web client's JavaScript origins. | Reuse `gmail-import.js`. Offered to editors only. Tokens stay in memory, and results stay in the import UI. |
| **Connect Calendar** | `calendar.events.owned` | Enable the Calendar API. Same web client and origin. | Google Identity Services token client, requested only when the traveler saves reminders. Writes only that traveler's events. Tokens stay in memory. |

Denied or revoked integrations can be reconnected independently. The client ID comes from deployment configuration (`config.js`), not user settings.

References: [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), [Calendar scopes](https://developers.google.com/workspace/calendar/api/auth)

### 6.2 Invitations and joining

Each **Copy invite link** creates one single-use invite for the chosen role. The organizer sends it to one traveler.

```mermaid
sequenceDiagram
    actor O as Organizer
    actor T as Traveler
    participant A as App
    participant DB as Supabase
    O->>DB: create_invite(trip, role)
    DB-->>O: Link with one-time token
    O->>T: Send link
    T->>A: Open /join#token
    A->>A: Move token to sessionStorage, strip it from URL
    A->>T: Sign in
    T->>A: Tap "Join trip"
    A->>DB: redeem_invite(token)
    DB->>DB: Lock invite, create or find membership (one transaction)
    alt Valid
        DB-->>A: Joined, open itinerary
    else Revoked, expired, used or invalid
        DB-->>A: Actionable error state
    end
```

Rules:
- `create_invite` generates 32 random bytes (`gen_random_bytes`), stores only the SHA-256 digest, and returns the token once.
- The token goes in the URL fragment, so it never reaches servers, logs, or referrers. Only an explicit, authenticated **Join trip** consumes it, so crawlers and email scanners can open the link safely.
- The join page shows the trip title and role only after sign-in. A peek RPC returns them for a valid unredeemed token.
- Accepting another link doesn't change an existing role. The organizer changes roles in the roster.
- Revoking a link blocks new joins through it.
- Removing a member sets the membership to `removed`. RLS then ends their reads and writes, and the trip leaves their **My trips**.

### 6.3 Itinerary, ideas and maps

**Ordering:** timed stops by wall-clock time, with position breaking ties, then flexible stops in their chosen position. Map pins and stop rows use the same numbered list.

**Maps:** an unresolved stop keeps its row number but gets no pin until a candidate is confirmed. Saved positions and the list stay available if the basemap fails. Keep the OpenStreetMap attribution. Photon search runs only on user action, with debouncing.

**Stop changes** (each is an RPC):

| Event | Result |
| --- | --- |
| Move a stop | Booking links are kept. The booking's reservation date isn't changed. If a linked booking's reservation date differs from the new day, the review shows **Check your ticket**, and the stop row keeps a date-mismatch hint. |
| Reorder | Updates `position` for flexible stops on that day |
| Remove a stop | Clears booking stop links and keeps the stop's date as the booking's itinerary date. Bookings, files and expenses remain. A source idea becomes available again. A stop without a source idea can optionally be kept as a new idea. |
| Shrink trip dates | Preview, then confirm. Out-of-range stops go back to Idea Hub, restoring the source idea or creating one. Their bookings keep their reservation dates and are listed as "outside trip dates". |

**Add to day:**

```mermaid
flowchart TD
    A["Add idea to day"] --> B{"Already scheduled?"}
    B -- Yes --> C["Open the existing day"]
    B -- No --> D["Choose an in-range date<br/>and optional start time"]
    D --> E["schedule_idea RPC: create stop with<br/>copied title and details, keep source idea ID"]
    E --> F["Open itinerary on that day"]
```

### 6.4 Imports

Every import path requires review before anything is written. Parsing and review run on the device and work offline. Staged input is kept in IndexedDB until it's saved or discarded.

```mermaid
flowchart TD
    D["Trip draft (version 1 JSON, ≤ 2 MB)"] --> R["readTripDraft"]
    R --> V["Validate date ranges, categories,<br/>unique stop refs, coordinate pairs"]
    P["Pasted confirmation"] --> Parse["readConfirmation"]
    G["Gmail selection"] --> Parse
    M["Manual entry"] --> Review
    Parse --> Match["Match to-dos by category, city,<br/>overlapping reservation dates, identifiers"]
    V --> Review["Preview and user review"]
    Match --> Review
    Review --> C{"Confirmed?"}
    C -- No --> Drop["Nothing saved"]
    C -- Yes --> Save["Save through RPC (needs connection)"]
```

- **Drafts:** the `import_draft` RPC creates the trip, the organizer membership, dated stops, ideas, and to-dos in one transaction. It maps refs to stable IDs once per request ID. Undated stops become ideas. A to-do whose `stopRef` points to an undated stop keeps its date, or stays unlinked.
- **Confirmation fields:** the importer reads times (check-in, departure and landing), the kind (a route needs two airports from `airports.js`, while "flight", "train" and "ferry" alone only label it), the service number, the from and to places, and builds the journey title `{number} {arrival}`. The confirmation code becomes the importer's own code (the importer must be a checked traveler, or clear it), and the status is Booked.
- **Confirmations:** a confirmed match updates the to-do in place: status `booked`, confirmation fields, stop link kept. **Add separately** creates a new booking.
- **Gmail:** before saving, show the selected fields or files and say that joined travelers will see them, except a flight, train or ferry's code and ticket, which only the importer sees. Import-only material stays out of the trip.
- Paste and manual entry stay available when Gmail permission is declined, expired, or unavailable.

### 6.5 Attachments

Supported files: PDF, PNG, JPEG, and WebP, up to 10 MB (proposed, see question 3). Tell the uploader that confirmations and files are shared with all joined travelers, or, for a flight, train or ferry, that the code and ticket are their own and visible only to them.

```mermaid
flowchart TD
    U["Select file"] --> V{"Size and magic bytes valid?"}
    V -- No --> R["Reject with reason"]
    V -- Yes --> Row["Insert attachment row (uploading)"]
    Row --> Up["Upload to tickets/trips/{trip}/{id}"]
    Up --> C{"finish_attachment RPC:<br/>object exists, size matches?"}
    C -- No --> Cl["Show retry. Stale 'uploading' rows<br/>are cleaned on next open."]
    C -- Yes --> Meta["Mark ready, bump revision"]
    Meta --> Get["Download through signed URL"]
    Get --> Cache["Cache blob after open or Save offline"]
```

- The bucket is private, with `allowed_mime_types` and `file_size_limit` set as a second check.
- **Viewing:** offer PDF download or local open where inline viewing is limited (iOS).
- **Errors:** report a missing or failed blob separately from network and permission errors.
- **Deletion:** delete the row first, so it disappears from shared results at once. Then delete the object. The client retries orphaned objects for its trips on the next open.
- **Stale copies:** remove them when the device sees the deletion or loses access.

### 6.6 Expenses and settlements

**Money rules**
- One currency per entry. Group every calculation by ISO currency code. No cross-currency transfers.
- Parse decimal strings at the currency's minor-unit precision with `minorUnits`, including zero and three decimals.
- Reject excess precision and out-of-range amounts on **both client and database** (`check` constraints plus RPC validation). Calculate with `BigInt` or safe integers and reject overflow.

**Splits**

| Method | Rule |
| --- | --- |
| Equal | Divide minor units by the participant count. Assign the remainder one unit at a time in stable member order. Show exact amounts before saving. |
| Exact | Each selected participant has a nonnegative share. The shares sum to the total. |

The payer and participants must be members of the same trip. Removed members keep their IDs and names in history. Only active members appear in the form.

**Balances**, per currency:

| Entry | Effect |
| --- | --- |
| Expense | Payer +total, each participant −share |
| Settlement | Sender +amount, recipient −amount |

Positive means the traveler is owed. Negative means they owe. Assert that balances sum to zero. Group spend is the sum of expense amounts only. Calculations run client-side from the snapshot in a pure `ledger.js` module, which can be tested in Node.

**Suggested transfers:** repeatedly pair the largest debtor with the largest creditor for the smaller of the two amounts. Ties break by stable member order. This matches the preview. When everything nets to zero, show the settled state and keep history.

**Recording a transfer**

```mermaid
flowchart TD
    A["Confirm suggestion against<br/>displayed trip revision"] --> B{"Request ID seen?"}
    B -- Yes --> C["Return recorded settlement"]
    B -- No --> D{"record_settlement RPC: role, currency,<br/>members, suggestion still current"}
    D -- "Suggestion stale" --> E["Refresh and ask to confirm again"]
    D -- "Not permitted or invalid" --> F["Reject"]
    D -- Pass --> G["Write settlement"]
```

Expenses are edited against their current version. A recorded payment is corrected only by an explicitly confirmed reversal linked to the original, which leaves an audit trail.

### 6.7 Calendar reminders

Google Calendar is the first provider. Ask for consent separately, only when the traveler saves reminders. Calls go directly from the browser with a short-lived token. Before writing, show the connected account and the destination: the traveler's primary calendar.

**Time resolution**

```mermaid
flowchart TD
    A["Venue wall time + IANA zone"] --> B{"Local time is..."}
    B -- Ambiguous --> C["Editor picks the instant"]
    B -- Nonexistent --> D["Request a corrected time"]
    B -- Valid --> E["UTC instant"]
    C --> E
```

Store the wall time and zone as entered. Show the venue time ("09:00 Milan"), the viewer's time and zone ("00:00 PST, Thursday, February 11"), and a relative hint ("3 months before dinner"). Show full dates when the conversion crosses midnight. The viewer's zone is the device zone.

**Event definition**

| Property | Value |
| --- | --- |
| ID | Client-generated base32hex ID, saved in `BookingReminder` before insert |
| Start / duration | Opening instant (or the traveler's check-again instant) / 5 minutes |
| Availability | Does not block time (`transparent`) |
| Visibility / attendees | Private / none |
| Reminders | Default reminders off. Popup overrides for the selected future offsets (Google allows at most 5, each up to 40,320 minutes). |
| Default offsets | 1,440, 10 and 0 minutes before (deduplicated) |
| Content | Short title ("Booking opens: {title}") and a link to `/trips/:id/bookings/:id` |
| Private extended property | Reminder ID, used to verify ownership on lookup |
| Excluded | Credentials, confirmation codes, ticket contents, trip roster |

Flag elapsed offsets before saving. If no selected offset is still in the future, ask for a new reminder time.

**Write and reconcile**

```mermaid
flowchart TD
    A["Save BookingReminder (requested)<br/>with event ID"] --> B["events.insert with that ID"]
    B --> C{"Outcome"}
    C -- Acknowledged --> D["Store event link, state applied"]
    C -- "409 duplicate or no response" --> E["events.get by ID,<br/>verify extended property"]
    E -- Found --> D
    E -- "Not found" --> B
    E -- "Lookup fails" --> F["Show error and allow retry"]
    C -- Failed --> F
```

- Edits patch the same event. **Remove from calendar** deletes it and sets the state to `removed`.
- Show distinct states for connection denied, consent revoked, offline, retryable provider error, and missing event.
- If an event was removed outside the app (`get` returns 404 or `cancelled`), offer to recreate it. A deleted event stays readable as `cancelled` and keeps its ID, so recreating (or re-adding after **Remove from calendar**) assigns a new event ID.
- Phase 0 spike (2026-12-29) confirmed the browser token flow with `calendar.events.owned`: insert by client ID → 200, replay → 409, extended property and popup overrides read back intact, delete → 204, then `get` → `cancelled`.

**Booking outcomes**
- **Booking open** is derived from the opening instant, with no notification.
- **Sold out** (editors) sets `sold_out_reported_at` and leaves the to-do open. **Remind me again** reopens reminder settings for this traveler with a new check-again instant. The shared opening time doesn't change.
- **Booked it** (editors) asks for the confirmation code, marks the booking `booked`, and deletes the reporter's own event for this booking.
- When a booking moves, is removed, or becomes booked, set every other traveler's reminder to `needs_review`. Each traveler sees "Remove or update your reminder" the next time they open the booking or reminder settings. Changing a personal event always requires its owner's token and a deliberate action.
- No push notifications and no simulated alerts.

References: [Events insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert), [Creating events](https://developers.google.com/workspace/calendar/api/guides/create-events), [Event fields](https://developers.google.com/workspace/calendar/api/v3/reference/events)

---

## 7. Legacy data migration

Legacy data lives in the `trip-manager` IndexedDB database at the local origin (`http://127.0.0.1:5173`). The hosted origin can't read it. The local app therefore gets an **Export trips** action that writes a versioned JSON bundle with embedded files. The hosted app imports that bundle.

```mermaid
flowchart TD
    A["Local app: Export trips<br/>(JSON bundle + files)"] --> P["Hosted app: choose bundle"]
    P --> Pv["Preview: trip, stop, booking, file counts,<br/>financial records to archive"]
    Pv --> S["Stage in IndexedDB for signed-in organizer"]
    S --> U["import_legacy RPC + file uploads,<br/>keyed by source IDs"]
    U --> V{"Dates, links, counts,<br/>files match preview?"}
    V -- No --> F["Mark items pending or failed"]
    F -->|retry without duplicates| U
    V -- Yes --> D["Verified"]
```

| Topic | Requirement |
| --- | --- |
| IDs | Keep source UUIDs when they're unused. Otherwise persist a source-to-destination map so a retry hits the same rows. |
| Carried over | Dates, note text, places, coordinates, booking links and metadata, supported files, locale. Undated stops become ideas. |
| Bad files | Flag unreadable or missing files per item. |
| Safety | The export is read-only. Leave the original browser data intact until the copy is verified. |
| Old finances | Budget limit, booking cost and share fields, and old expense entries go to an owner-only archive in original currency and minor units. |
| New ledger | Starts empty. A traveler may re-enter a reviewed item as a shared expense, choosing payer and participants. |
| Disclosure | Warn at migration and sharing that joined travelers will see confirmation details and tickets, except flight, train and ferry codes and tickets, which each traveler sees only for themselves. |

Test repeated import and partial failure before rolling this out to existing users.

---

## 8. Deployment and configuration

### 8.1 Cloudflare Pages

- [ ] Connect `main` to a Pages project. Build command: `sh scripts/build.sh`. Output directory: `dist`. Feature branches get preview URLs.
- [ ] Publish only browser assets, plus `_headers` (CSP, `Referrer-Policy`, `nosniff`).
- [ ] Rely on SPA fallback for deep links (no `404.html`).
- [ ] Use the assigned `*.pages.dev` origin for the pilot (`trip-manager.pages.dev` is only an example). Use a preview-branch origin for testing.
- [ ] Put the canonical origin, Supabase URL, anon key, and Google client ID in `config.js`, one per environment.

References: [Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/), [Serving pages](https://developers.cloudflare.com/pages/configuration/serving-pages/)

### 8.2 Supabase

- [ ] Create a pilot project. Keep SQL migrations under `supabase/migrations/` and apply them with the Supabase CLI.
- [ ] Configure Auth (Google provider, site URL, redirect allowlist for the pilot and test origins).
- [ ] Create the private `tickets` bucket with MIME and size limits.
- [ ] Enable RLS on every table and add storage policies. Add pgTAP or SQL tests for each policy.

| Limit (free tier) | Value |
| --- | --- |
| Database | 500 MB |
| File storage | 1 GB |
| Pause | After 7 days of low activity |

Monitor ticket storage. If Supabase pauses the pilot, resume it from the dashboard and check the API before inviting travelers.

References: [Pricing](https://supabase.com/pricing), [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [Row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control)

### 8.3 Google OAuth

**Pilot**
- [ ] The deployment owner creates one web OAuth client that serves Supabase sign-in, Gmail, and Calendar. Enable the Gmail and Calendar APIs.
- [ ] Add the pilot and test origins as authorized JavaScript origins. Add Supabase's callback as a redirect URI on the sign-in client.
- [ ] Set the audience to external, **Testing**, and list the users.
- [ ] Test with at least two Google accounts. A connector failure must leave the user signed in.

Testing mode allows up to 100 listed users. Authorizations expire after seven days, but the browser token flow just asks again. This limit is separate from trip membership and the basic identity scopes. Workspace administrators may restrict access.

**Wider distribution**
- [ ] Publish a homepage and privacy policy on a verifiable domain.
- [ ] Confirm ownership and callback requirements for every OAuth domain.
- [ ] Submit for Google review, describing the actual data flow, including Gmail-derived booking fields and saved files.

`gmail.readonly` is a restricted scope. Storing or transmitting restricted-scope data through servers requires a security assessment. Fetching in the browser doesn't by itself exempt data that is later saved to the backend. Manual and paste import must keep working while approval is pending. Start the review during Phase 6, because review lead time is outside the team's control.

References: [Audience settings](https://support.google.com/cloud/answer/15549945), [App states](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview), [Domain verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance), [Restricted scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)

### 8.4 Maps

OpenStreetMap tiles and the public Photon server are acceptable for a small pilot. Show attribution, send no bulk requests, and cache no tiles beyond normal HTTP caching. Before a wider release, move to a tile and geocoding provider with a usage agreement.

### 8.5 Alternative host

Vercel Hobby can serve the same static files with an SPA rewrite for personal, non-commercial use, against the same Supabase backend. Switching requires updating the canonical origin, OAuth origins and redirects, and generated links. ([Vercel Hobby](https://vercel.com/docs/plans/hobby))

---

## 9. Implementation phases

### 9.1 Overview

```mermaid
flowchart LR
    P0["0. Groundwork"] --> P1["1. Shell and design system"]
    P0 --> P2["2. Accounts, trips, sharing"]
    P1 --> P2
    P2 --> P3["3. Itinerary, ideas, maps"]
    P2 --> P5["5. Expenses"]
    P3 --> P4["4. Bookings, imports, tickets"]
    P4 --> P6["6. Reminders and outcomes"]
    P4 --> P7["7. Migration and pilot"]
    P5 --> P7
    P6 --> P7
```

- Phases 1 and 2 overlap after the schema exists.
- Phase 5 depends only on Phase 2, so it can run in parallel with Phases 3 and 4.
- Each phase ends with a deployed preview build and its exit criteria checked in both languages at phone and desktop widths.
- Every phase keeps the existing Node tests green and adds tests for the pure modules it introduces.

### 9.2 Phase 0: Groundwork

| | |
| --- | --- |
| **Goal** | Environments and decisions in place before feature work |
| **Tasks** | Create the Cloudflare Pages project (pilot and preview), the Supabase project, and the Google Cloud project with the consent screen in Testing. Add `config.js` per environment. Set up the `supabase/migrations/` and SQL-test workflow. Vendor `supabase-js` (the browser bundle, loaded on demand by `auth.js`). Spike: Calendar `events.insert` with a client-assigned ID and popup overrides from a browser token. Spike: `navigator.storage.persist()` and eviction behavior on iPhone Safari. Settle the open questions in section 11. Run `scripts/phase0-wizard.sh` to complete the setup steps that need your accounts. |
| **Deliverables** | A deployed "hello" build on `*.pages.dev` that signs in with Google through Supabase. Spike notes. |
| **Exit** | Sign-in round-trip works on the pilot origin on iPhone Safari and desktop. Questions 1 to 3 are decided. |

### 9.3 Phase 1: Shell and design system

| | |
| --- | --- |
| **Goal** | The app frame every later screen plugs into |
| **Tasks** | Add a History API router with the routes from 5.1, absolute asset paths, and SPA fallback in `server.mjs` and `sw.js`. Split `app.js` into per-screen modules. Build design tokens and components: header with offline status, bottom tab bar, pills and chips, dark lead card, field-row list, sheet, and dialog. Build the My trips layout with countdown logic and fallback card. Persist the language selector. Add the not-available page. |
| **Deliverables** | `router.js`, `ui/` components, `countdown.js` with tests, the updated service worker |
| **Exit** | Deep links and reloads land on the right screen. Sheets close with Escape and back, and restore focus. The layout matches the preview at 390 px and stays the same hierarchy at 1280 px. |

### 9.4 Phase 2: Accounts, trips and sharing

| | |
| --- | --- |
| **Goal** | Live shared trips with enforced roles |
| **Tasks** | Schema for `Trip`, `TripMember`, and `Invite`, with `auth_role`, RLS, and the revision trigger. Sign-in flow with return-to-route. Trip create (scratch) and My trips from the server. Who's going sheet with roles, `create_invite`, peek, `redeem_invite`, revoke, role change, and remove. Snapshot fetch, revision polling, and the version-conflict flow (4.3). Per-account IndexedDB snapshots, sign-out wipe, and lost-access wipe. |
| **Deliverables** | Migrations and policy tests, `api.js` (snapshot, conditional update, RPC wrapper with request IDs), `sync.js`, `/join` page |
| **Exit** | Two accounts in two browsers. View and edit invites are enforced, including role change, revocation, removal, and replayed redemption. Cross-device updates appear within one poll. A same-record edit shows a conflict and keeps the input. The *Access* checks in section 10 pass. |
| **Interim scope** | Trips stored on a device before sign-in stay in the legacy database. They are fully editable, marked **On this device**, and migrated in Phase 7. Shared trips carry trip details and the roster only. Their stops, bookings, ideas and expenses stay read-only (empty) until Phases 3 to 5 add those tables, so nothing is written that a later phase would have to merge. Draft import still creates a device trip until `import_draft` (Phase 3). |
| **Status (2026-12-29)** | Done: migration `20261229120000_trips_members_invites.sql`, pgTAP tests in `supabase/tests/database/`, `api.js`, `sync.js`, `sharing.js` with tests, `screens/people.js`, `screens/join.js`. Migration applied to the pilot, and 52 of 52 pgTAP checks pass (`sh scripts/test-db.sh`). The two-account exit check passed on the preview (role enforcement, role change, conflict, replayed join, revocation, removal). **Phase 2 complete.** |

### 9.5 Phase 3: Itinerary, ideas and maps

| | |
| --- | --- |
| **Goal** | The planning loop from the design |
| **Tasks** | `Stop` and `Idea` schema with the active-link unique index. Itinerary date strip, day context, lead-card rules (5.3), and day plan. Stop details, add/edit, the `move_stop` RPC with the ticket-date check, the `remove_stop` RPC, and reorder. Trip-date shrink preview. Idea Hub with combinable URL filters, Save an idea, Choose a day, and the `schedule_idea` RPC. Day map on `day-map.js`: numbered pins, unresolved accent, caption, Set location, Retry map. Draft import through the `import_draft` RPC, with undated stops becoming ideas. |
| **Deliverables** | `itinerary.js` (ordering, lead card, day context) with tests. Draft-to-RPC mapping tests. |
| **Exit** | Every day type in the design renders correctly from imported sample data. Concurrent scheduling of one idea yields one stop. Map and list numbering always match. The day list works with the map blocked. |
| **Scope notes** | The `Booking` table landed in this phase, because draft import creates to-dos and removing a stop has to keep its booking's date. Members can read bookings; editing, attachments and the storage bucket stay in Phase 4. A stop's day changes only through **Move** (`move_stop`). Deleting a stop by any path keeps linked bookings on its day (a `before delete` trigger). Trip-date changes go through `set_trip_dates`, and a plain update that would strand stops is refused (`dates_in_use`). |
| **Status (2026-12-30)** | Code complete: migration `20261230120000_stops_ideas_bookings.sql`, `supabase/tests/database/phase3_plan.test.sql` (45 checks), `plan.js` (one operations layer for device and shared trips), `screens/stop.js`, the Idea Hub sheets, and `tests/plan.test.mjs`. Migration applied to the pilot, and all 97 policy checks pass (`sh scripts/test-db.sh`). The two-browser exit check passed on production (2026-12-29) with `tests/fixtures/phase3-check-trip.json`, covering every day type except a saved ticket, map and list numbering after a reorder and across browsers, the day list with map tiles blocked, and concurrent **Add to day** of one idea yielding one stop. Shared trips can't hold files until Phase 4, so the saved-ticket lead card moved to Phase 4's exit. **Phase 3 complete.** |

### 9.6 Phase 4: Bookings, imports and tickets

| | |
| --- | --- |
| **Goal** | Reservations and tickets shared and available offline |
| **Tasks** | Booking editing grants and policies (the `Booking` table exists since Phase 3), the `Attachment` schema and the storage bucket with policies. Bookings list with summary, filters, featured booking-window card, and role-aware row actions. Booking detail and manual entry. Confirmation import (paste, Gmail, manual) with on-device staging, match review, and in-place update. Attachment upload flow (6.5). Ticket viewer with entry-point back, Save offline, and missing state. Offline readiness calculation and header status. Sharing disclosure copy. |
| **Deliverables** | `matching.js` with tests, `files.js` (upload, finish, cache, evict), Gmail wired to the deployment client ID |
| **Exit** | Viewer and editor in separate browsers can both open a shared PDF and a QR image. A stop with a saved ticket shows the `Timed entry` or `Train` lead card with **Open ticket** (moved from Phase 3). Tickets open offline after a browser restart on iPhone Safari. A matched confirmation keeps its booking ID, stop link, and files. Tickets offline and the *Offline and revocation* checks pass. |
| **Status (2026-12-30)** | Done: migration `20261231120000_bookings_attachments.sql` (booking insert, update and delete for editors; `attachment` table; private `tickets` bucket with read, upload and delete policies; `finish_attachment`; files and stale uploads in the snapshot), `supabase/tests/database/phase4_files.test.sql` (27 checks), `files.js`, `matching.js`, the booking details sheet (`/trips/:tripId/bookings/:bookingId`), the shared ticket viewer, and header readiness. Migration applied to the pilot, and all 124 policy checks pass (`sh scripts/test-db.sh`). Scope notes: the featured booking-window card moves to Phase 6 with the opening-time entry. Booking entry and confirmation import stay dialogs over the sheet. Imported confirmations are staged in memory until saved, not in IndexedDB. Cost and share stay device-only until Phase 5. Confirmation import reads any site's confirmation, not only Booking.com and Trip.com, and attaching a ticket marks a to-do booked. The two-browser exit check passed on the preview (2026-12-30). **Phase 4 complete.** |
| **Status (2026-12-30), itinerary band** | Done: migration `20270103120000_booking_travelers.sql` (additive: `booking_traveler`, `traveler_code`, `attachment.member_id`, journey fields, `set_booking_travelers`, `leave_booking`, the removed-member trigger and `bookings_json`), `supabase/tests/database/band_travelers.test.sql`, `travelers.js`, `times.js`, `airports.js`, `band.js`, `screens/journey.js`, the booking form's kind, times and travelers, the importer's times and journey fields, and 12-hour times app-wide (commits `616d8dc..ec5223d`). Final-review fixes: migration `20270104120000_traveler_privacy.sql` (each traveler's code and pass are their own; a journey is deleted only by its sole traveler), not yet applied to the pilot. Design: [design/itinerary-band-decisions.md](design/itinerary-band-decisions.md). |

### 9.7 Phase 5: Expenses and settlement

| | |
| --- | --- |
| **Goal** | Shared ledger that replaces the personal budget |
| **Tasks** | `Expense`, `ExpenseShare`, and `Settlement` schema with checks. `ledger.js` (balances, equal split, suggested transfers), ported from and tested against the preview's logic. Expenses, Add/Edit expense, Balances, Settle up with the confirm dialog, and the `record_settlement` RPC with request IDs. Payment reversal. Remove the budget views, `totals`, `bookingShare`, and booking cost and share fields from the UI. |
| **Deliverables** | `ledger.js` with tests for remainder, exact, payer excluded, removed member, JPY, a three-decimal currency, and zero-sum |
| **Exit** | The *Ledger* checks in section 10 pass. A replayed settlement records once. No budget controls remain. |
| **Status (2026-12-30)** | In progress: migration `20270101120000_ledger.sql` (`expense`, `expense_share` and `settlement` tables with amount and share checks, read-only RLS for members, and the `save_expense`, `delete_expense`, `record_settlement` and `reverse_settlement` RPCs; expenses and settlements in the snapshot), `supabase/tests/database/phase5_ledger.test.sql` (41 checks), `ledger.js` with 8 tests, and the Expenses, Balances, Settle up and expense form screens (`screens/expenses.js`). The budget views, `totals`, `bookingShare` and the booking cost and share fields are removed. Migration applied to the pilot (2026-12-30), and all 165 policy checks pass (`sh scripts/test-db.sh`). Scope note: device trips have no travelers, so they get no ledger; their Expenses tab shows earlier entries read-only until the Phase 7 move. Existing cost and share values on device bookings are kept in the data but no longer shown. Expense rows show the total rather than a +/− impact, and owed amounts are red; `design/Phone.html` is updated to match. |

### 9.8 Phase 6: Reminders and booking outcomes

| | |
| --- | --- |
| **Goal** | Personal calendar reminders for booking windows |
| **Tasks** | Opening time entry with zone resolution (ambiguous and nonexistent times). Set reminder screen with presets, exact local times, and elapsed-offset flags. Calendar token client, insert, reconcile, patch, delete, and **Open in calendar**. `BookingReminder` with owner-only RLS. Booking open, Sold out, Remind me again, and Booked it. Mark other travelers' reminders `needs_review`. Start Google verification (8.3). |
| **Deliverables** | `zones.js` (wall time to instant) with tests for DST gaps and overlaps and cross-midnight dates. `calendar.js`. |
| **Exit** | The *Calendar* checks in section 10 pass against two test calendars. Only the reporter's event is removed on **Booked it**. A connector failure leaves the rest of the app working. |

### 9.9 Phase 7: Migration and pilot release

| | |
| --- | --- |
| **Goal** | Bring existing data across and open the pilot |
| **Tasks** | **Export trips** in the local app. Hosted bundle import with preview, staging, the `import_legacy` RPC, file upload, retry, and the owner-only financial archive. CSP and header review. Accessibility pass (keyboard, screen reader labels, 44 px targets, contrast). Run the full section 10 matrix on the pilot origin. Write the pilot runbook (resume a paused project, add test users, rotate config). |
| **Deliverables** | Export and import with tests for repeat and partial failure. Release checklist results. |
| **Exit** | Every journey in the [PLAN.md](PLAN.md) release acceptance passes on the hosted pilot, on iPhone Safari and a desktop browser, in both languages. **This is the gate for general invites.** |
| **After exit** | Version 1 is complete. Before general invites, set up the separate dev database and the migration flow in [RELEASE.md](RELEASE.md#after-version-1-dev-flow). Until then, every deployment shares one Supabase project. |

---

## 10. Release verification

**Access**
- [ ] Anonymous users and members of other trips can't fetch protected rows, RPC results, or storage objects.
- [ ] Viewers can read confirmations and tickets and write their own reminders, but can't write trip or ledger data, and see no edit actions.
- [ ] A removed member loses access on the next request, and their cache is cleared on reconnect.

**Concurrency**
- [ ] Two editors save different records at the same time.
- [ ] Same-record edits produce a conflict with preserved input.
- [ ] Replayed settlement, import, idea scheduling, or invite acceptance yields one logical result.
- [ ] Edits appear on other devices on reconnect or the next foreground refresh.

**Itinerary**
- [ ] Lead-card rules for timed, flexible, transfer, open, departure, and empty days.
- [ ] Moving a ticketed stop shows the ticket-date check. The booking date is unchanged.
- [ ] Removing a scheduled idea's stop returns the idea to Idea Hub.
- [ ] The band lists flights, trains, ferries, stays and cars in time order. Each traveler sees and edits only their own confirmation code and ticket; only the booking details are shared. **Remove me** removes only them.

**Calendar**
- [ ] Two travelers create separate events for one booking, and changes affect only the owner's event.
- [ ] Cross-midnight and daylight-saving conversions, and the zero offset.
- [ ] Declined or revoked consent, missing event, lost response after a successful insert.

**Ledger**
- [ ] Equal split with remainder, exact shares, payer excluded from own split, removed member with a balance.
- [ ] EUR, USD, JPY and a three-decimal currency.
- [ ] Zero-sum per currency. Group spend unchanged after settlement.

**Offline and revocation**
- [ ] Saved PDF and QR image open with the network disabled on mobile Safari after a browser restart.
- [ ] Header status for ready, offline, and not ready. Uncached and evicted files. Basemap failure.
- [ ] Cache cleared on sign-out and when a revoked member reconnects.

**Migration and regression**
- [ ] Re-importing a partly migrated trip keeps stable IDs, booking links, and readable files.
- [ ] The archive is owner-only, and the shared ledger stays empty until an expense is recorded.
- [ ] Version 1 draft import and Gmail confirmation import still work. Existing Node tests pass.

---

## 11. Open questions

Each question has a proposed default, so work can proceed if no one decides.

| # | Question | Proposed default | Needed by |
| --- | --- | --- | --- |
| 1 | Should a dedicated **Dining** booking category be added? | No. Use `attraction`, to keep draft version 1 compatible. | Phase 4 |
| 2 | Should **Booked it** remove other travelers' reminders automatically? | No. Flag them as `needs_review` (6.7). | Phase 6 |

Resolved since the previous draft:

- Organizer transfer (decided in Phase 0): no transfer in the first release. The organizer can't leave a trip, only delete it.
- Sync (decided in Phase 0): a 10-second foreground poll. Switch to Realtime only if the pilot needs it.
- Uploads (decided in Phase 0): 10 MB, PDF, PNG, JPEG, WebP. Convert HEIC on the client when the browser can decode it.
- Featured-trip and group order: decided in 5.3.
- Pages Functions runtime compatibility: no server code in the first release (1.2).
- Bookings outside a shortened trip range: they keep their reservation dates and are flagged (6.3).
