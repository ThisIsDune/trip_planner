# Itinerary band: flights, stays and car rentals

Status: draft for approval, 2026-12-30. Decision log: [design/itinerary-band-decisions.md](../../../design/itinerary-band-decisions.md). Mockups: [design/itinerary-band-details.html](../../../design/itinerary-band-details.html). The sections marked **Decided** are the reference.

## Why

Hotels and car rentals span several days, but a booking can show on only one day or under one stop. The moments that matter, check-in and check-out, pick-up and return, and when each traveler lands or leaves, don't appear anywhere in the itinerary. Groups often travel on different flights, so "who lands when" is the question on travel days. Each traveler also needs their own confirmation code and boarding pass to hand, not someone else's.

## Goals

- **Itinerary band.** Each day shows a band under the date strip. It lists, in time order, every flight that lands or departs that day, hotel check-ins and check-outs, and car pick-ups and returns, with times and who is on each flight.
- **Details sheet.** Tapping a band item opens that booking in the Journey sheet: both ends side by side, who's on it, and the signed-in traveler's own confirmation and file.
- **Who's on a booking.** Bookings record which travelers they cover. Flights carry a confirmation code and boarding pass per traveler.
- **Times on bookings.** Start and end times can be entered and imported, and flights can store a departure airport.
- **12-hour times.** Times are 12-hour across the whole app.

## Non-goals

- **No flight status.** No live flight data, delays or gates.
- **Attractions stay as they are.** Attraction tickets, even timed ones, keep today's behavior in the day plan (confirmed).
- **No per-person hotel or car files.** Hotels and cars keep one shared confirmation and file.
- **No change to day plan stops or the dark day card logic,** other than removing the bookings that now live in the band.

## Anti-goals

- **No duplicates.** Showing the same flight, check-in or pick-up both in the band and in the day plan.
- **Privacy.** A traveler seeing another traveler's personal confirmation or boarding pass, even on the same flight (revised 2026-12-30: each traveler sees only their own).
- **Shared flights.** One traveler's Delete wiping a flight others are still on.
- **Busy middle days.** The band adds no clutter to days without timed bookings: no band at all, and no "Night 3 of 6" lines.

## Constraints

- **Stack.** Vanilla JS modules, Supabase with RLS, and a private `tickets` bucket. Follow the existing patterns in `plan.js`, `sync.js`, `screens/*.js` and the migrations in `supabase/migrations/`. Database changes go in a new additive migration with pgTAP checks under `supabase/tests/database/`, run with `sh scripts/test-db.sh`.
- **Local trips.** Trips stored only on this device (`!trip.shared`) have a single user. Who's on a booking and personal fields collapse to that user, with no faces and no "Others" row.
- **Revised spec rule.** This changes a rule in PLAN.md and IMPLEMENTATION.md §3.3: "confirmations and ticket files are visible to all joined travelers". For flights, trains and ferries, each traveler's confirmation and pass become visible only to that traveler (revised 2026-12-30; earlier drafts let travelers on the same flight see each other's). The journey details stay shared. Updating both documents is part of this work (confirmed).
- **Roles are unchanged.** Viewers stay read-only, including for their own confirmation code and boarding pass (confirmed).
- **Languages.** English and Simplified Chinese strings in `strings.js` for every new label.

## Approaches considered

**Where the timed bookings appear** (from itinerary-multiday.html):
- **A. Timed rows on key days only.** Quiet, but no hint of where you sleep, and it mixes bookings into the stop list.
- **B. Key days plus "Staying" rows** on the days between. Familiar, but it lengthens every day.
- **C. A band under the date strip** (chosen). It keeps bookings apart from stops and answers "what's fixed today?" before you scroll.

**Band layout** (itinerary-band-flights.html), six options: list with faces, **timeline** (chosen), people first, swipeable tiles, a summary that opens, and a day ruler. The timeline won because order and waiting time matter most when people arrive separately.

**Details sheet** (itinerary-band-details.html), six options: field rows, **Journey** (chosen), moment first, pass card, rail, and people and files. Journey won because both ends read at a glance.

**Who's on a booking, as data:**
- **A. A `member_ids uuid[]` column** on `booking`. Simple, but per-person confirmations and files have nowhere to live, and RLS per person is awkward.
- **B. A `booking_traveler` table** with one row per booking and member, holding that traveler's confirmation code. Attachments get an optional owner (chosen). Each person's data gets its own row and policy.

## The design

### Data

- **`booking_traveler`**: trip, booking, member, personal confirmation code (text, 120 characters or fewer), and version.
  - Unique per booking and member. Composite foreign keys follow the existing `(trip_id, …)` pattern.
  - A booking with no traveler rows means everyone on the trip, which keeps existing bookings working.
  - The form defaults to everyone.
- **`booking.kind`**: `flight`, `train`, `ferry`, `car_rental`, or null, so the band knows what each transport booking is. Trains and ferries go in the band (confirmed).
  - **Journeys:** flights, trains and ferries. Everything this doc says about a flight's travelers, personal confirmation code, personal ticket (boarding pass), Remove me and Others on this flight applies to all three (my call: train and ferry tickets are usually per person too). The labels follow the kind: "Others on this train", "Your ticket".
  - Stays are recognized by category `stay`.
  - The importer sets `kind` when it recognizes a flight or rental. The form offers it under Transport.
- **Journey fields on `booking`**: the service number (flight or train number, or ferry name), the departure place and the arrival place. For flights, the places are three-letter IATA codes. For trains and ferries, they are station or port names (text, 80 characters or fewer).
  - The departure date and time are the reservation start date and time. The landing date and time are the reservation end date and time.
  - For a stay, start and end are check-in and check-out. For a car rental, they are pick-up and return.
- **`attachment.member_id`** (optional): set means a personal file, such as a boarding pass. Null means shared, as today.
- **RLS:**
  - **Shared rows:** booking, shared attachments, and `booking_traveler` membership rows (who is on it) stay readable by every trip member.
  - **Personal confirmation codes and personal attachments:** readable only by their own traveler, and only while that traveler is on the booking (revised 2026-12-30). Store the confirmation code so no other member, on the flight or not, can read it. For example, use a view or a column the snapshot filters by the caller's membership. The builder picks the mechanism.
  - **The `tickets` bucket:** the storage read policy gets the same rule for personal files.
- **Snapshot:** `trip_snapshot` returns bookings with their travelers, kind and airports. It carries only the caller's own personal code and personal files, for the journeys they're on.

### Writing personal data

- **Personal codes and passes:** each traveler sees and edits only their own code and pass (revised 2026-12-30, replacing "an editor on a flight can set anyone's on it"). An editor or organizer on a flight sets or replaces their own. Editors not on the flight can't. Anyone who can edit may add themselves to a flight, but that shows them only their own code and pass. The flight details are shared. Viewers can't write anything, their own rows included (confirmed). The write policies on `booking_traveler` codes, personal `attachment` rows and the storage insert all follow this rule.
- **Who's on it:** changing who's on a booking is a shared edit, for editors and organizers.
- **Shared fields:** shared booking fields keep today's role rules, editors and organizers only.
- **Edit:** changes shared fields (flight number, title, times, airports) for everyone.
- **Delete:** a journey is deleted by anyone on it or by the organizer, and the server enforces this too (`can_delete_booking`). Deleting it removes the other travelers' tickets too. Other bookings keep the editor rule (revised 2026-12-31, decision 28).
- **Remove me:** an editor or organizer on a flight with more than one traveler sees Remove me. It deletes their `booking_traveler` row and their personal attachment. If the booking has no traveler rows, which means everyone, it first creates rows for everyone else. When the last traveler is removed, the booking is deleted.
- **Not on the flight:** an editor who isn't on a flight sees Edit, but no Delete or Remove.
- **Viewers:** they see no Edit, Delete or Remove, as today.
- **Travelers taken off:** the server deletes their code and personal file rows (`set_booking_travelers`), since nobody else can see them.
- **Removed members:** when a member is removed from the trip, their `booking_traveler` rows and personal attachments are deleted. A flight left with no travelers is deleted. Their faces no longer show.

### Band (itinerary screen)

- **Where it sits:** under the date strip, above the dark day card. It shows only when the day has at least one item.
- **Items for a day, sorted by time** (real time across zones since 2026-12-31; see IMPLEMENTATION.md, Booking band). Items with a date but no time are included too (confirmed). They show with an empty time column after the timed items, so existing date-only stays and cars appear in the band straight away. The items are:
  - each journey whose start date (Departs) or end date (Lands, or Arrives for trains and ferries) is that day
  - each stay whose check-in or check-out is that day
  - each car rental whose pick-up or return is that day
- **Layout (Timeline):**
  - The time sits on the left, then a dot on a rail.
  - The title line is "🛬 Lands:" or "🛫 Departs:" followed by the travelers' avatars. A stay or car shows "🛏 Chalet Lagazuoi" or "🚗 Rental car".
  - The second line is the flight number and airport. A flight landing uses the arrival airport ("BA 2584 VCE"), and a departure uses the arrival airport of that flight ("BA 2585 LHR"). A stay or car shows "Check in", "Check out", "Pick up, Venice Airport" or "Return, Venice Airport".
  - Your own flight's dot is lime.
- **Time zones:** journey times are local to each end. For trains and ferries, the Journey sheet shows no duration (my call: station names have no zone, and cross-border trips would come out wrong).
- **Flight durations:** flight times are local to each airport. The Journey duration comes from a small built-in list of airports and their IANA time zones. It's hidden when either airport isn't on the list. Wait notes compare flights at the same airport, so they need no zones.
- **Wait notes:** between two consecutive flights of the same direction that day, a grey note gives the gap, like "2h 35m until Leo lands" or "1h 25m before Leo's flight". The wording is the builder's call within that pattern.
- **Journey title:** a flight's title is the flight number plus the arrival airport, like "BA 2584 VCE". A train or ferry's title is its number or name plus the arrival station or port, like "FR 9512 Milano Centrale". The importer and the form produce it. In the band, trains use 🚆 and ferries use ⛴, with "Departs:" and "Arrives:".
- **Not in the day plan:** bookings shown in the band are left out of the day plan rows and out of `leadCard` selection on the days they appear in the band, so they never appear twice.
- **Tapping:** tapping an item opens the booking route (`/trips/:tripId/bookings/:bookingId`) in the Journey sheet.

### Journey sheet (booking details)

- **Replaces the details sheet** for flights, stays and car rentals. Other bookings keep today's field-row sheet.
- **Top:** title and kind, then a mist block with the start on the left and the end on the right, joined by a line.
  - **Flight:** Departs LHR 6:10am, Sat Jan 23, and Lands VCE 9:05am, with the duration on the line.
  - **Stay:** Check in 3pm, then Check out 11am, with "6 nights".
  - **Car rental:** Pick up 12pm, then Return 2pm, with "6 days".
  - Stays and cars show their place under the block.
- **Rows:**
  - **Who's on it:** names and faces. The same label for a car means everyone in the car.
  - **Your confirmation** with Copy (flights). A stay or car shows the single shared Confirmation.
  - **Your boarding pass** (flights).
  - **Others on this flight:** removed (2026-12-31). It repeated Who's on it.
  - **You're not on this flight:** shown when the signed-in traveler isn't on it, with a link to their own flight that day if there is one.
- **Actions:**
  - The main button is Open boarding pass, Attach your boarding pass, or Open {file} for a stay or car.
  - Then Edit, plus Delete or Remove me per the rules above.
  - Today's "visible to everyone who has joined" note changes to match the new privacy for personal files.

### Booking form

- **Times:** each date gets a time beside it. Labels follow the kind: Check-in / Check-out, Pick-up / Return, Departs / Lands, or Start / End.
- **Journeys:** add the kind (flight, train, ferry, car rental or other) under Transport, the service number, and the departure and arrival places.
- **Who's on this booking:** a checklist of active members, all checked by default. Hidden for local trips.
- **Show in itinerary:** bookings that appear in the band don't need the stop or day link. For those kinds, the option list leads with "On its dates", which is the default. The builder decides whether the other options stay for these kinds.

### Importer

- **Times:** read check-in and check-out times, pick-up and return times, and flight departure and landing times ("from 15:00", "Check-in: 3:00 PM").
- **Journeys:** read the flight or train number and the airport codes or station names, where the email has them.
- **Kind:** set `kind`.
- **Title:** for flights, build the title as "{flight number} {arrival code}".
- **Confirmation code:** a flight confirmation's code becomes the importer's own personal code (revised 2026-12-30; it no longer goes to every listed traveler). An importer who isn't among the travelers is asked to tick themselves or clear the code. Each traveler adds their own. The migration moves codes already stored on existing flight bookings to every traveler on that flight. `booking.confirmation_code` then stays empty for flights, so nobody off the flight can read it. Stays and cars keep using it as the shared code.
- **Status:** keep today's rule that an import marks the booking Booked.

### 12-hour times

`formatTime` in `ui.js` moves to 12-hour output for every locale: "3pm", "10:30am", and Chinese in 12-hour form. Minutes are dropped on the hour. This affects every screen that shows a time. Time inputs keep the browser's native control.

## Left to the builder

- **Storing personal codes safely** under RLS (a view, a separate table, or a filtered snapshot), as long as no member other than the code's own traveler can read it.
- **Wait-note wording and rounding.**
- **Exact Chinese 12-hour format**, using Intl with a 12-hour clock.
- **Phases:** whether this ships as one phase or several, for example data and form first, then band and sheet.
- **Remove me as a function:** do the last-traveler delete in a function, so the policies stay simple.
- **Migrating existing bookings:** no traveler rows means everyone, and kind is null unless the title says "Car Rental". The builder can backfill car rentals from that title.

## Open questions

None.
