# Itinerary Band Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- **Band:** show flights, trains, ferries, hotel check-in and check-out, and car pick-up and return in a timeline band on each itinerary day.
- **Journey sheet:** each band item opens a Journey details sheet.
- **Who's on it:** each booking records who's on it, and journeys carry a confirmation code and ticket for each traveler.
- **Times:** the app shows 12-hour times.

**Architecture:**
- **Database:** an additive Supabase migration adds journey columns on `booking`, a `booking_traveler` table (who's on it, readable by every member), a `traveler_code` table (personal codes, readable only by travelers on the booking), and an optional `attachment.member_id` for personal files. All of it is guarded by RLS plus two RPCs.
- **Logic:** pure modules hold the logic, so Node tests cover it: `times.js`, `airports.js` and `band.js`.
- **Screens:** they render from the trip snapshot as today: `screens/itinerary.js` (band), the new `screens/journey.js` (sheet), and `editors.js` (form).

**Tech Stack:** Vanilla ES modules, Supabase (Postgres, RLS, Storage), pgTAP through `sh scripts/test-db.sh`, and `node --test tests/*.test.mjs`.

**Spec:** [docs/superpowers/specs/2026-12-30-itinerary-band-design.md](../specs/2026-12-30-itinerary-band-design.md). Decision log: [design/itinerary-band-decisions.md](../../../design/itinerary-band-decisions.md). Mockups: [design/itinerary-band-details.html](../../../design/itinerary-band-details.html) (the **Decided** sections).

## Global Constraints

- **Migration:** additive only. The cached Phase 5 app must keep working against the new schema. Name it `supabase/migrations/20270103120000_booking_travelers.sql`.
- **Journeys:** kinds `flight`, `train` and `ferry`. Band kinds are the journeys plus `car_rental` and category `stay`. Attractions keep today's behavior.
- **Roles:** viewers can't write anything, their own personal rows included. Personal codes and files are written only by an editor or organizer who is on that booking.
- **No rows means everyone:** a booking with no `booking_traveler` rows means everyone on the trip. That keeps legacy bookings working. Saving from the new form always writes explicit rows on shared trips.
- **Personal data:** codes and files of a journey are readable only by travelers on that booking. Shared data is readable by all members: travelers, stays, cars and shared files.
- **Times:** 12-hour everywhere, for example `3pm` and `10:30am`, with minutes dropped on the hour in English. Chinese uses Intl with `hour12: true`.
- **Journey titles:** a flight is `{number} {arrival IATA}`, for example `BA 2584 VCE`. A train or ferry is `{number} {arrival station}`, for example `FR 9512 Milano Centrale`.
- **Strings:** every new string goes in `strings.js` with English and Simplified Chinese.
- **Local trips:** device trips (`!trip.shared`) have one user. Show no faces, no "Others" row and no Remove me. The personal code is `booking.reference`, and the personal files are `booking.files`.

## Review Focus

1. **A booking with no traveler rows and a viewer opening it.** A legacy flight has no rows. Everyone counts as on it, so every member sees its code. Pinned by a test in Task 1 (`legacy booking: everyone is on it`) and in Task 2 (`travelersOf: empty means all active`).
2. **The last traveler leaves, or is removed from the trip.** The booking must be deleted, not fall back to "everyone". Pinned in Task 1 (`removing the only traveler deletes the flight`).
3. **A flight that lands the day after it departs,** like a red-eye. It shows Departs on day 1 and Lands on day 2. Pinned in Task 4 (`overnight flight appears on both days`).
4. **A stay with check-in but no check-out date, or a time with no date.** It shows check-in only, with no crash. Pinned in Task 4 (`stay without end shows check-in only`).
5. **An airport missing from the time-zone list, or a lowercase code typed.** The duration is hidden and the code is upper-cased on save. Pinned in Task 3 (`unknown airport gives null`) and Task 2 (`bookingRow upper-cases IATA`).

---

### Task 1: Database: journey columns, travelers, personal codes and files

**Files:**
- Create: `supabase/migrations/20270103120000_booking_travelers.sql`
- Create: `supabase/tests/database/band_travelers.test.sql` (copy the setup pattern from `phase4_files.test.sql`: users, `pg_temp.act_as`, and `create_trip`)

**Interfaces:**
- **Produces, `booking` columns:**
  - `kind text check (kind in ('flight','train','ferry','car_rental'))`, nullable
  - `service_number text not null default '' check (char_length(service_number) <= 40)`
  - `depart_place text not null default '' check (char_length(depart_place) <= 80)`
  - `arrive_place text not null default '' check (char_length(arrive_place) <= 80)`
  - A check that, when `kind = 'flight'`, each non-empty place matches `^[A-Z]{3}$`.
  - Insert and update grants on all four columns.
- **Produces, `booking_traveler`:** `(trip_id, booking_id, member_id, primary key (booking_id, member_id))`, with composite foreign keys to `booking(trip_id, id)` (on delete cascade) and `trip_member(trip_id, id)`. Readable by any member. Written only through `set_booking_travelers`.
- **Produces, `traveler_code`:** `(trip_id, booking_id, member_id, code text check (char_length(code) <= 120), version, primary key (booking_id, member_id))`.
  - Read policy: `public.on_booking(booking_id)`.
  - Insert, update and delete: `auth_role(trip_id) in ('editor','organizer') and on_booking(booking_id)`, and `member_id` must be a traveler on the booking.
- **Produces, `attachment.member_id uuid`:** nullable, composite foreign key to `trip_member`.
  - Read policy becomes: `auth_role(trip_id) is not null and (member_id is null or on_booking(booking_id))`.
  - Insert policy adds: `member_id is null or on_booking(booking_id)`.
- **Produces, `public.on_booking(p_booking uuid) returns boolean`:** SECURITY DEFINER. It's true when the caller is an active member of the booking's trip and either the booking has no traveler rows or the caller's member row is among them.
- **Produces, storage:** `tickets_read` adds an `on_booking` check for objects whose attachment row has a `member_id`. Add a definer helper `ticket_read_allowed(p_name text)`.
- **Produces, `public.set_booking_travelers(p_booking uuid, p_members uuid[]) returns void`:** invoker.
  - Calls `require_editor`. Every member must be active on the trip. An empty array raises `invalid_members` (22023).
  - It replaces the rows, then deletes `traveler_code` rows and personal `attachment` rows for members no longer listed.
  - Returns without deleting storage objects. The client deletes those files first.
- **Produces, `public.leave_booking(p_booking uuid) returns boolean`:** SECURITY DEFINER.
  - It requires an editor or organizer who is `on_booking`.
  - If there are no rows, it first inserts every other active member.
  - It deletes the caller's row and code, and their personal attachment rows.
  - If no rows remain, it deletes the booking and returns `true`. Otherwise it returns `false`.
- **Produces, the removed-member trigger:** a trigger on `trip_member` for an update of `state` to `removed`. It deletes that member's `booking_traveler`, `traveler_code` and personal `attachment` rows, then deletes any journey booking left with zero traveler rows that had rows before.
- **Produces, the backfill:** `update public.booking set kind = 'car_rental' where category = 'transport' and lower(title) = 'car rental'`, since that's the title the importer gave rentals.
- **Known gap:** the trigger and `set_booking_travelers` delete personal attachment rows but not their storage objects. The client deletes files first wherever it can. Objects left behind by member removal are unreachable through RLS, and cleaning them up is out of scope.
- **Produces, `bookings_json`:** recreate it and `trip_snapshot` (copy the latest definitions from `20270101120000_ledger.sql` and `20261231120000_bookings_attachments.sql`). Add:
  - `'kind'`, `'number'`, `'from'`, `'to'`
  - `'travelers'`: an array of member ID text, empty when none
  - `'codes'`: an object `{ memberId: code }` from `traveler_code`, which RLS already filters
  - `'memberId'` on each entry of `'files'`, `''` when shared

- [ ] **Step 1: Write `band_travelers.test.sql`.** Set up an organizer (A), an editor (E), a viewer (V) and an outsider. A flight has travelers A and V, and E isn't on it. Assert each of these, with the test name as written:
  - `legacy booking: everyone is on it`: with no traveler rows, V can select a `traveler_code` row written by A.
  - `traveler sees codes`: after `set_booking_travelers(b, array[A, V])`, A sees V's code.
  - `non-traveler sees no codes`: E sees zero `traveler_code` rows for the booking.
  - `non-traveler cannot read personal file`: E can select the shared attachment, but not the personal one with `member_id = V`.
  - `viewer cannot write own code`: V's insert into `traveler_code` throws `42501`.
  - `editor off the flight cannot write codes`: E's insert throws `42501`.
  - `travelers list must be active members`: passing the outsider's ID throws `22023`.
  - `leave keeps the flight for others`: A calls `leave_booking`, which returns false. The booking exists and V is the only row.
  - `removing the only traveler deletes the flight`: the organizer sets V's `trip_member.state` to `removed`, and the booking row is gone.
  - `snapshot carries journey fields`: `trip_snapshot` as V contains `kind = 'flight'`, `travelers` with V, and `codes` with V's code.
  - `flight places must be IATA`: updating `depart_place` to `'London'` on a flight throws `23514`.
- [ ] **Step 2: Run it and check that it fails.** Run `sh scripts/test-db.sh supabase/tests/database/band_travelers.test.sql`. Expected: `✗ … did not finish`, because the tables don't exist.
- [ ] **Step 3: Write the migration** per the Interfaces above. Follow the existing pattern: `record_before_update` and `bump_trip_revision` triggers on both new tables, `revoke all … from anon, authenticated` before the grants, and a final `revoke execute … / grant execute … to authenticated` for the new functions.
- [ ] **Step 4: Apply the migration and run the full suite.** Apply it with `supabase db push`, then run `sh scripts/test-db.sh`. Expected: every file `✓`, with `band_travelers.test.sql` showing `failed=0`.
- [ ] **Step 5: Commit**, with the message `Add booking travelers, personal codes and journey fields`.

### Task 2: Client data: booking shape, saving travelers and codes, personal files

**Files:**
- Modify: `plan.js` (`bookingRow`, `saveBooking`, `attachFiles`, plus new exports)
- Modify: `files.js:59` (`uploadFile` gets an options argument)
- Modify: `sharing.js:26-33` (`fromServer` normalizes bookings)
- Create: `travelers.js` (pure rules)
- Test: `tests/travelers.test.mjs`, `tests/files.test.mjs`

**Interfaces:**
- **Consumes:** the Task 1 columns and RPCs (`set_booking_travelers`, `leave_booking`), the snapshot keys `kind`, `number`, `from`, `to`, `travelers`, `codes` and `files[].memberId`.
- **Produces, in `travelers.js`:**
  - `JOURNEYS = ['flight', 'train', 'ferry']`
  - `isJourney(booking) → boolean`
  - `isBandBooking(booking) → boolean`: a journey, `car_rental`, or category `stay`
  - `travelersOf(trip, booking) → memberId[]`: the booking's `travelers`, or every active member's ID when that's empty, or `[]` for local trips
  - `isOnBooking(trip, booking, memberId) → boolean`
  - `codeFor(trip, booking, memberId) → string`: on a shared journey, `booking.codes[memberId] ?? ''`. Otherwise `booking.reference`.
  - `personalFile(booking, memberId) → file | null`
  - `canWritePersonal(trip, booking, myId) → boolean`: `canEditContent(trip, 'bookings') && isOnBooking(…)`. True on local trips.
  - `myMemberId(trip, userId) → string`: the active member whose `userId` matches, or `''` on local trips. Screens pass `account.user?.id`.
  - `journeyTitle({ kind, number, to }) → string`: `'BA 2584 VCE'` or `'FR 9512 Milano Centrale'`, trimmed, `''` when there's no number.
- **Produces, in `plan.js`:**
  - `bookingRow(item)` also maps `kind` (or null), `number→service_number`, `from→depart_place` and `to→arrive_place`, upper-cased when the kind is flight. For journeys it writes `confirmation_code: ''`.
  - `saveBooking(trip, existing, item, { added, removed, travelers, codes })`: on shared trips, after the row saves, it calls `rpc('set_booking_travelers', { p_booking, p_members: travelers })` when `travelers` is given. Before that RPC, it deletes the personal files of travelers being dropped, using `deleteFile`. Then it upserts `traveler_code` for each `[memberId, code]` in `codes`.
  - `setTravelerCode(trip, booking, memberId, code) → Promise<void>`
  - `leaveBooking(trip, booking, myId) → Promise<void>`: it deletes my personal file, then calls `rpc('leave_booking')`. When the RPC would leave nobody (the travelers are just me), it calls `deleteBooking` instead. Then it refreshes.
  - `attachFiles(trip, booking, added, { memberId } = {})` passes `memberId` through.
- **Produces, in `files.js`:** `uploadFile(trip, booking, prepared, { memberId = null } = {})` inserts `member_id`.
- **Produces, in `sharing.js`:** `fromServer` gives each booking defaults: `kind ?? null`, `number ?? ''`, `from ?? ''`, `to ?? ''`, `travelers ?? []`, `codes ?? {}`, and `memberId` on each file, defaulting to `''`.

- [ ] **Step 1: Write the failing tests.**
  - In `tests/travelers.test.mjs`:
    - `travelersOf: empty means all active`: with members `a` (active) and `r` (removed), a booking with `travelers: []` gives `['a']`.
    - `isOnBooking respects explicit rows`
  - `myMemberId finds the active member for a user`
    - `codeFor uses personal codes on shared journeys and reference elsewhere`
    - `canWritePersonal is false for viewers and for editors off the booking`
    - `journeyTitle builds flight and train titles`: `{kind:'flight', number:'BA 2584', to:'VCE'}` gives `'BA 2584 VCE'`, and `{kind:'train', number:'FR 9512', to:'Milano Centrale'}` gives `'FR 9512 Milano Centrale'`.
  - In `tests/files.test.mjs`, add `bookingRow upper-cases IATA and blanks journey codes`: `{kind:'flight', from:'lhr', to:'vce', reference:'X1'}` gives `depart_place 'LHR'`, `arrive_place 'VCE'` and `confirmation_code ''`. A stay keeps `confirmation_code 'X1'`.
- [ ] **Step 2: Run them and check that they fail.** Run `node --test tests/travelers.test.mjs tests/files.test.mjs`. Expected: FAIL, because `travelers.js` isn't found and the `depart_place` assertions fail.
- [ ] **Step 3: Implement** `travelers.js` and the `plan.js`, `files.js` and `sharing.js` changes per the Interfaces.
- [ ] **Step 4: Run them and check that they pass.** Run `node --test tests/*.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit**, with the message `Read and save booking travelers, personal codes and files`.

### Task 3: 12-hour times and airport time zones

**Files:**
- Create: `times.js`
- Create: `airports.js`
- Modify: `ui.js:32` (`formatTime` delegates to `clockText(value, state.locale)`)
- Test: `tests/times.test.mjs`

**Interfaces:**
- **Produces:** `clockText(value: 'HH:MM', locale) → string`.
  - English: `'15:00'` gives `'3pm'`, `'10:30'` gives `'10:30am'`, `'00:00'` gives `'12am'` and `'12:00'` gives `'12pm'`.
  - Other locales: Intl with `hour12: true`.
- **Produces:** `durationText(minutes, locale) → string`: `115` gives `'1h 55m'` and `60` gives `'1h'`.
- **Produces:** `AIRPORT_ZONES`, an object mapping IATA codes to IANA zones. It has about 150 of the busiest airports, and must include LHR, LGW, CDG, FRA, AMS, MAD, BCN, FCO, MXP, VCE, MUC, ZRH, VIE, DUB, IST, DXB, DOH, SIN, HKG, NRT, HND, ICN, PEK, PVG, CAN, SYD, LAX, SFO, JFK, EWR, ORD, ATL, DFW, SEA, YYZ, YVR and MEX.
- **Produces:** `flightMinutes({ from, to, startDate, startTime, endDate, endTime }) → number | null`. It returns null when either zone is unknown or any part is missing.

- [ ] **Step 1: Write the failing tests:**
  - `clockText formats English 12-hour`: assert the four values above.
  - `clockText uses 12-hour in Chinese`: `clockText('15:00','zh-CN')` includes `'下午'`.
  - `flightMinutes uses each airport's zone`: LHR 06:10 to VCE 09:05 on `2027-01-23` gives `115`.
  - `overnight flight crosses the date`: JFK `2027-01-23` 22:00 to LHR `2027-01-24` 10:00 gives `420`.
  - `unknown airport gives null`: `from: 'XXX'` gives `null`.
  - `durationText`: `115` gives `'1h 55m'` and `60` gives `'1h'`.
- [ ] **Step 2: Run them and check that they fail.** Run `node --test tests/times.test.mjs`. Expected: FAIL, because the module isn't found.
- [ ] **Step 3: Implement** `times.js` and `airports.js`. `flightMinutes` gets each zone's UTC offset for the local date and time, using `Intl.DateTimeFormat(…, { timeZone, timeZoneName: 'longOffset' })`. Then switch `ui.js` `formatTime` over.
- [ ] **Step 4: Run them and check that they pass.** Run `node --test tests/*.test.mjs`. Expected: all pass. Check that `grep -rn "formatTime" screens *.js` callers still read correctly. No caller depends on the 24-hour form.
- [ ] **Step 5: Commit**, with the message `Show 12-hour times; add airport time zones for flight durations`.

### Task 4: Band rules

**Files:**
- Create: `band.js` (pure)
- Modify: `itinerary.js:21-22` (`stopBookings` and `dateBookings` leave out band bookings on their band days)
- Test: `tests/band.test.mjs`

**Interfaces:**
- **Consumes:** `isBandBooking`, `isJourney`, `travelersOf` and `journeyTitle` from Task 2.
- **Produces:** `bandItems(trip, date, myId) → Item[]`. Each `Item` is `{ booking, moment, time, who, mine }`:
  - `moment` is one of `'depart'`, `'arrive'`, `'checkin'`, `'checkout'`, `'pickup'` or `'return'`.
  - `time` is `'HH:MM'` or `''`. `who` is a list of member IDs, `[]` for non-journeys. `mine` is a boolean.
  - Start moments: a journey's start date gives `depart`, a stay's gives `checkin`, and a car rental's gives `pickup`.
  - End moments: the end date gives `arrive`, `checkout` or `return`.
  - Sort timed items by time, then untimed items in booking order.
  - Only bookings with status `booked` or `todo` count. A booking without a start date doesn't appear.
- **Produces:** `waitNote(items, index) → { minutes, otherWho } | null`. For consecutive journey items with the same moment (`arrive` after `arrive`, or `depart` after `depart`), both timed, it gives the gap to the next one.
- **Produces:** `onBandDay(booking, date) → boolean`, which `itinerary.js` uses to filter.

- [ ] **Step 1: Write the failing tests** (build a trip fixture inline, like `tests/matching.test.mjs`):
  - `arrival day lists flights, car and check-in in time order`: the moments come out as `['arrive','arrive','pickup','checkin']`, with times `['09:05','11:40','12:00','15:00']`.
  - `overnight flight appears on both days`: depart on the 23rd, arrive on the 24th.
  - `stay without end shows check-in only`
  - `untimed stay sorts after timed items`
  - `middle days have no stay item`
  - `mine marks flights I am on`
  - `waitNote gives the gap to the next arrival`: `155` minutes, and `otherWho` is `['leo']`.
  - `attractions never appear`
  - `dateBookings leaves out a car rental on its pick-up day`: add this one in `tests/band.test.mjs`, importing `dateBookings` from `itinerary.js`.
- [ ] **Step 2: Run them and check that they fail.** Run `node --test tests/band.test.mjs`. Expected: FAIL, because the module isn't found.
- [ ] **Step 3: Implement** `band.js` and the `itinerary.js` filter.
- [ ] **Step 4: Run them and check that they pass.** Run `node --test tests/*.test.mjs`. Expected: all pass, including the existing `shell.test.mjs` `leadCard` tests.
- [ ] **Step 5: Commit**, with the message `Add band rules for journeys, stays and car rentals`.

### Task 5: Band on the itinerary screen

**Files:**
- Modify: `screens/itinerary.js:80-95` (render the band between the date strip and `lead(trip, day)`)
- Modify: `style.css` (a `.band` block; copy the values from the mockup's `.band` rules in `design/itinerary-band-details.html`)
- Modify: `strings.js`

**Interfaces:**
- **Consumes:** `bandItems` and `waitNote` (Task 4), `clockText` and `durationText` (Task 3), and `journeyTitle` (Task 2).
- **Produces:** `bandHtml(trip, day) → string`, with no band when there are no items.
  - Each row is `<a class="band-row" href="${bookingHref(trip, booking)}">`, laid out as time, dot (`.mine` when `item.mine`), title line and second line.
  - Title lines:
    - journeys: `🛬 Lands:`, `🛫 Departs:` or `🚆/⛴ Arrives:`, then faces from `avatar(name)`, with mine marked
    - stays: `🛏 {title}`
    - car rentals: `🚗 {title}`
  - Second lines:
    - journeys: the `journeyTitle`
    - stays: `Check in` or `Check out`
    - car rentals: `Pick up, {city}` or `Return, {city}`
  - Wait-note strings are `waitUntilLands` ("{time} until {names} land") and `waitBeforeFlight` ("{time} before {names}'s flight").
- **New string keys (English and Chinese):** `bandLands`, `bandDeparts`, `bandArrives`, `checkIn`, `checkOut`, `pickUp`, `returnCar`, `waitUntilLands`, `waitBeforeFlight`.

- [ ] **Step 1: Implement `bandHtml`** and insert it into `itineraryView`. Untimed rows leave the time column empty.
- [ ] **Step 2: Run the unit tests.** Run `node --test tests/*.test.mjs`. Expected: all pass.
- [ ] **Step 3: Check the band by eye.** Use the `run` skill and the pilot account. On a shared trip with the mockup's data, check:
  - Sat shows four rows with a wait note.
  - Sun shows Jiahua's flight only.
  - A middle day has no band.
  - A dated stay with no time shows with an empty time.
  - Tapping a row opens the booking sheet.
  - The layout holds at 320px width.
- [ ] **Step 4: Commit**, with the message `Show the booking band on itinerary days`.

### Task 6: Journey sheet

**Files:**
- Create: `screens/journey.js`
- Modify: `screens/bookings.js:99-180` (`bookingSheet` returns `journeySheet(trip, booking)` when `isBandBooking(booking)`; other bookings keep today's sheet)
- Modify: `style.css`, `strings.js`

**Interfaces:**
- **Consumes:** `travelersOf`, `isOnBooking`, `codeFor`, `personalFile`, `canWritePersonal` and `isJourney` (Task 2), plus `attachFiles(…, { memberId })`, `leaveBooking`, `deleteBooking`, `openFile`, `flightMinutes`, `durationText` and `clockText`.
- **Produces:** `journeySheet(trip, booking) → { html, mount(sheet) }`. It follows the decided mockup "Details: 2. Journey, personal to whoever opens it".
  - **Mist block:** start on the left and end on the right.
    - Flight: the IATA code is the large text, with the time and date underneath.
    - Train or ferry: the time is the large text, with the place underneath.
    - Stay or car: the time is the large text, with the date underneath.
  - **The line between the ends:**
    - flights: `durationText(flightMinutes(…))`, hidden when it's null
    - trains and ferries: nothing
    - stays: `{n} nights`
    - cars: `{n} days`
  - **Place line:** stays and cars show a place line, a pin and the city.
  - **Rows, in order:**
    - Who's on it, with faces.
    - Your confirmation with Copy, using `codeFor(me)`. Non-journeys show Confirmation.
    - Your ticket: "Your boarding pass" for flights, "Your ticket" for trains and ferries.
    - Others on this {flight/train/ferry}: each other traveler's pass state, plus Open when one is saved. Journeys only, and only when I'm on the booking.
    - You're not on this {kind}: shown when I'm not on a shared journey, with a link to my own journey that day if there is one.
  - **Primary button:**
    - Open boarding pass or Open ticket when I have a personal file.
    - Attach your boarding pass when `canWritePersonal`.
    - Open {file} for a stay or car with a shared file.
    - Otherwise none.
  - **Edit:** shown when `canEditContent`.
  - **Second button:**
    - Remove me when I'm on a shared journey with more than one traveler and can edit.
    - Delete for non-journeys, local trips, or when I'm the only traveler.
    - Nothing when I'm not on the journey.
  - **Sharing note:** "Your confirmation and ticket are visible only to travelers on this {kind}." for journeys. Other bookings keep the `sharedWithTravelers` note.
- **Behavior:**
  - Remove me confirms with `tf('leaveBookingPrompt', { booking })`, then calls `leaveBooking`, then announces `removedFromBooking` and closes the sheet.
  - Attach uses the existing prepare, stage and save flow with `{ memberId: me.id }`.

- [ ] **Step 1: Write the pure helpers and their tests.** Add `sheetButtons(trip, booking, myId) → { primary: 'openPass'|'attachPass'|'openFile'|null, secondary: 'removeMe'|'delete'|null, edit: boolean }` to `travelers.js`. Add these tests to `tests/travelers.test.mjs`:
  - `editor on shared flight gets attachPass and removeMe`
  - `viewer on flight gets openPass only when a file exists, never removeMe`
  - `editor off the flight gets edit and no delete`
  - `local trip flight gets delete`
- [ ] **Step 2: Run them and check that they fail.** Run `node --test tests/travelers.test.mjs`. Expected: FAIL, because `sheetButtons` isn't defined.
- [ ] **Step 3: Implement** `sheetButtons`, `screens/journey.js` and the `bookings.js` branch, plus the strings: `yourConfirmation`, `yourBoardingPass`, `yourTicket`, `othersOnThis`, `notOnThis`, `attachYourPass`, `openBoardingPass`, `removeMe`, `leaveBookingPrompt`, `removedFromBooking`, `personalVisibility`, `nightsN` and `daysN`.
- [ ] **Step 4: Run all tests, then check by eye.** Run `node --test tests/*.test.mjs`. Expected: all pass. Then check the sheet with the `run` skill, signed in as two pilot accounts on one flight and a third account off it. Expected:
  - Each account sees its own code.
  - The editor on the flight can attach for themselves.
  - The account off the flight sees "You're not on this flight" and no Delete.
  - A viewer sees no write buttons.
- [ ] **Step 5: Commit**, with the message `Add the Journey booking sheet with personal confirmation and tickets`.

### Task 7: Booking form

**Files:**
- Modify: `editors.js:428-475` (`editBooking`)
- Modify: `strings.js`

**Interfaces:**
- **Consumes:** `saveBooking(…, { travelers, codes })`, `journeyTitle` and `isBandBooking`.
- **Produces, fields:**
  - **Kind:** `kind` is a select shown only for category `transport`: flight, train, ferry, car rental or other. The importer sets it.
  - **Journey fields:** `number`, `from` and `to`, shown for journeys. Flight places are inputs with `maxlength="3"`, upper-cased.
  - **Times:** `bookingStartTime` and `bookingEndTime` are `type="time"` inputs beside each date. The date labels follow the kind:
    - stays: check-in and check-out
    - car rentals: pick-up and return
    - journeys: departs, and lands for flights or arrives for trains and ferries
    - everything else: start and end
  - **Travelers:** a "Who's on this booking" checklist of active members, all checked by default, required to have at least one. Hidden on local trips.
  - **Show in itinerary:** for band bookings, the options are "On its dates" (value `''`, the default) plus "Under {stop}". "Show on a specific day" is removed for these kinds.
- **Behavior:**
  - On save of a journey, a blank title becomes `journeyTitle(values)`.
  - When a journey has a `reference` (typed or imported), `codes` gets that reference for every checked traveler who has no code yet. This covers the migration of old shared flight codes the first time an editor saves the booking as a flight.
  - Picking files in the form attaches them as the saver's personal ticket for journeys, and as shared files otherwise.

- [ ] **Step 1: Write a failing test.** Add `bookingCodes(values, travelers, existingCodes) → { [memberId]: code }` to `travelers.js`. Add the test `reference fills missing traveler codes only` to `tests/travelers.test.mjs`. Given travelers `[a, b]`, existing `{ a: 'OLD' }` and reference `'NEW'`, it returns `{ b: 'NEW' }`.
- [ ] **Step 2: Run it and check that it fails.** Run `node --test tests/travelers.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the form fields, label switching, checklist and save wiring, plus the new strings.
- [ ] **Step 4: Run all tests, then check by eye.** Run `node --test tests/*.test.mjs`. Expected: all pass. With the `run` skill:
  - Add a flight with two travelers. The band shows it, and each traveler sees the code.
  - Edit a stay to add a check-in time. The band row gains the time.
- [ ] **Step 5: Commit**, with the message `Booking form: kind, journey fields, times and travelers`.

### Task 8: Importer

**Files:**
- Modify: `import-booking.js` (`read`, plus new helpers)
- Modify: `editors.js:492-503` (apply the new draft fields)
- Test: `tests/import-booking.test.mjs`

**Interfaces:**
- **Produces:** `readConfirmation` adds `kind`, `number`, `from`, `to`, `startTime` and `endTime` (`'HH:MM'` or `''`). For journeys, `title` becomes `journeyTitle`.
- **Times:** read from the same labelled fields as the dates, for example "Check-in: from 15:00", "Check-in 3:00 PM", "Pick-up … 13:00", "Departs 06:10" and "Arrives 09:05". 12-hour input is converted to 24-hour.
- **Kind:**
  - `flight` from "flight number", "flight", an airline code plus number (`/\b[A-Z0-9]{2}\s?\d{1,4}\b/` next to a flight label), or two IATA codes in a `XXX – YYY` or `XXX → YYY` route.
  - `train` from "train number", "train" or "carriage".
  - `ferry` from "ferry".
  - `car_rental` when it's a rental, as today.
- **Existing behavior:** the existing deep-equal tests get the new keys, which are empty or null when not found. Every existing assertion stays true otherwise.

- [ ] **Step 1: Write the failing tests:**
  - `reads check-in and check-out times`: "Check-in: Saturday, January 23, 2027 (from 15:00)" and "Check-out: … (until 11:00)" give `startTime '15:00'` and `endTime '11:00'`.
  - `reads 12-hour times`: "Check-in: 2027-01-23 3:00 PM" gives `'15:00'`.
  - `reads a flight`: "Flight number: BA 2584 / London Heathrow (LHR) → Venice (VCE) / Departs 23 Jan 2027 06:10 / Arrives 23 Jan 2027 09:05" gives `kind 'flight'`, `number 'BA 2584'`, `from 'LHR'`, `to 'VCE'`, `title 'BA 2584 VCE'` and the two times.
  - `reads a train`: "Train number: FR 9512 / From: Venezia S. Lucia / To: Milano Centrale / Departure 26/01/2027 10:25" gives `kind 'train'`, `title 'FR 9512 Milano Centrale'`.
  - `rental keeps pick-up and drop-off times`: the existing Booking.com rental fixture gives `startTime '13:00'`, `endTime '13:00'` and `kind 'car_rental'`.
  - Update the existing `deepEqual` expectations with the new keys.
- [ ] **Step 2: Run them and check that they fail.** Run `node --test tests/import-booking.test.mjs`. Expected: FAIL on the new keys.
- [ ] **Step 3: Implement** the importer changes, and apply `kind`, `number`, `from`, `to` and the times in the `editors.js` import callback.
- [ ] **Step 4: Run them and check that they pass.** Run `node --test tests/*.test.mjs`. Expected: all pass, including `gmail-import.test.mjs`.
- [ ] **Step 5: Commit**, with the message `Import times, kinds and journey details from confirmations`.

### Task 9: Spec documents

**Files:**
- Modify: `PLAN.md`: the Shared trips and permissions bullet "Booking confirmations and ticket files saved to a shared trip are visible by default to all joined travelers…". Add: for flights, trains and ferries, each traveler's confirmation and ticket are visible only to travelers on that booking. Viewers stay read-only. Also update the Itinerary row with the band.
- Modify: `IMPLEMENTATION.md`:
  - §2.1 and §2.2: add `BookingTraveler` and `TravelerCode`, and the new Booking and Attachment fields.
  - §3.1 and §3.3: the personal-data rule.
  - §5.3: the itinerary band and Journey sheet.
  - §6.4: what the importer now reads.
  - §5.4: 12-hour times.
  - §9: a status row for this work.
- Modify: `design/itinerary-band-decisions.md`: mark it as built, with the commit range.

- [ ] **Step 1: Edit the three documents** to match what Tasks 1 to 8 built. Name the migration file and the new test file in the IMPLEMENTATION.md status row.
- [ ] **Step 2: Check that no stale rule remains.** Run `grep -n "visible by default to all joined travelers\|hourCycle: 'h23'" PLAN.md IMPLEMENTATION.md ui.js`. Expected: no stale match. The PLAN.md sentence now carries the journey exception.
- [ ] **Step 3: Commit**, with the message `Document the itinerary band, booking travelers and personal tickets`.
