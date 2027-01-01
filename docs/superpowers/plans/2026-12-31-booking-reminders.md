# Booking Reminders and Outcomes Implementation Plan

> Use a task-by-task implementation workflow. Each task includes its own verification.

**Goal** — Travelers can save personal Google Calendar reminders for booking windows. Editors can report shared booking outcomes.

**Architecture** — `zones.js` resolves the venue time. The booking stores the wall time, zone and resolved instant. Owner-only reminder records persist Google event IDs and write status, and the browser calls Calendar directly.

**Tech stack** — Vanilla ES modules, `Intl`, Node tests, Supabase Postgres with pgTAP and Google Identity Services.

**Spec** — [IMPLEMENTATION.md §6.7, §8.3 and §9.8](../../../IMPLEMENTATION.md#67-calendar-reminders) and [PLAN.md](../../../PLAN.md#booking-window-reminders).

## Global constraints

- A viewer can manage their own reminders on a trip they can read. Shared outcome changes require editor or organizer access.
- Keep Google tokens in memory. Reminders stay outside shared trip snapshots. Calendar events contain the booking title and a link, with private visibility, transparent availability and an empty attendee list.
- Use Calendar delivery and keep all app copy in `strings.js` in English and Simplified Chinese.
- Keep the production frontend compatible with the additive database migration. Run the database tests locally or on an authorized test database. The production rollout follows [RELEASE.md](../../../RELEASE.md).

## Review focus

- Reopening a saved autumn overlap must preserve the chosen instant. Check it in the booking editor.
- Viewers on the same booking must be able to manage separate reminders that remain invisible to each other. Verify this in pgTAP and with two calendars.
- A lost Calendar insert response must reconcile to the original event. A wrong-account or foreign event must remain untouched.
- A missing provider event must use a fresh event ID on explicit recreation.
- A booking can become booked even if Google is unavailable. Keep the reporter's cleanup visible and flag every other owner's reminder.

### Task 1 — Resolve venue wall time

**Files** `zones.js`, `tests/zones.test.mjs`.

- [x] Add failing tests for Milan to Los Angeles on the previous date, Toronto's spring gap and autumn overlap, Lord Howe's half-hour overlap, Apia's skipped date and invalid inputs.
- [x] Implement `resolveWallTime(value, zone)`, accepting `YYYY-MM-DDTHH:mm` and a named IANA zone. Return `{ status, instants }` with `invalid`, `gap`, `unique` or `overlap`, and chronologically sorted UTC ISO instants. Implement `wallTimeInZone(instant, zone)` for previewing the date and minute in a different zone.
- [x] Run `node --test tests/zones.test.mjs`. All five tests pass.

### Task 2 — Set and display an opening time

**Files** `editors.js`, `plan.js`, `screens/bookings.js`, `screens/journey.js`, `strings.js`, `server.mjs`, `sw.js`, a new migration and `supabase/tests/database/phase6_reminders.test.sql`.

- [x] Expose `opensAtLocal`, `opensZone` and `opensAt` on bookings. Reuse `booking.opens_at_local` and `booking.opens_zone`, add `opens_at timestamptz`, grant editor writes through existing booking policies, and return the fields from `bookings_json`. Test editor acceptance of both Toronto overlap instants, viewer write rejection and snapshot round-trip. The server rejects a supplied instant that does not round-trip to the supplied wall time and zone.
- [x] Show optional venue date and time controls on to-dos. Require a correction for a gap and a deliberate choice for an overlap. Display both overlap offsets and preserve the saved choice on edit. Save the same fields for on-device and shared trips and allow an editor to clear an opening time.
- [x] Show full venue and device dates on the booking sheet, a relative hint against the reservation date when present, and **Booking open** once due. Feature the earliest upcoming opening in Bookings, with a link to its details. Add the consumed browser modules to the local server allowlist and service worker shell, and bump the cache for the release.
- [x] Run the Node tests and build, and verify saved, cleared, ambiguous and nonexistent opening times through the editor. The new SQL assertions also pass in disposable PostgreSQL using synthetic Supabase auth and storage schemas.

### Task 3 — Persist private reminders and reconcile Calendar writes

**Files** `calendar.js`, `booking-reminders.js`, `tests/calendar.test.mjs`, `tests/booking-reminders.test.mjs`, the migration and pgTAP file from Task 2.

- [ ] Create `booking_reminder` with one active booking identity per owner and booking, `calendar_id = 'primary'`, the connected Google subject, Google event ID and link, target instant, offsets, version, state and last error. Use `requested`, `applied`, `needs_review` and `removed`. Owner reads must work for cleanup after booking deletion or loss of trip access. Require current trip membership when creating or scheduling a reminder. Validate booking and trip association and prevent clients from setting another owner. Preserve a private cleanup row when the booking disappears and clear its shared content links. Test anonymity, two owners, viewer writes, wrong-trip targets, removed members and stale writes.
- [ ] Implement `calendarEvent({ eventId, reminderId, title, instant, offsets, bookingUrl })`. Trim and deduplicate future offsets, with at most five and a range from 0 to 40,320 minutes. Use a five-minute event, popup overrides, private visibility, transparent availability and `extendedProperties.private.reminderId`. Verify zero, UTC crossing, and exclusion of booking secrets in tests.
- [ ] Connect Calendar from its own user action using Google Identity Services and `calendar.events.owned`. Use the standard Google identity scopes to verify the connected account before showing the primary destination and enabling writes. Bind stored events to that account's subject. Clear the Calendar token on sign-out or disconnect and isolate it from Gmail.
- [ ] Implement create, read, patch and delete against `calendars/primary/events`. Persist a `requested` row with a client-assigned ID before insert. On insert conflict or network failure, look up that ID and match the private ownership property before accepting it. Retry insert once only when that lookup confirms absence. Patch and delete must also verify account and ownership, with an event precondition when supported. On missing or cancelled events, allow explicit recreation with a new ID. Test a lost response, conflicting ownership, revoked consent, wrong account, deletion and recreation with mocked requests.

The reminder table, owner policies, Google connector, and event reconciliation are implemented. The private reminder policies and booking-change checks ran in disposable PostgreSQL. Live two-account verification is tracked below.

### Task 4 — Manage reminders in the booking and account screens

**Files** `router.js`, `app.js`, `screens/reminders.js`, `screens/bookings.js`, `screens/journey.js`, `screens/account.js`, `strings.js`, `sw.js` and `server.mjs`.

- [x] Add the `reminders` sheet route under a booking, connect **Set reminder** on the featured opening card, and add an owner-only cleanup view on Account. Offer 1,440, 10 and 0 minutes, preview the exact local dates and times, mark elapsed choices, and require a future choice or a new check time. Keep shared controls locked for viewers while leaving personal reminder controls enabled.
- [x] Show the Google account and primary calendar before enabling Save, then confirm the next reminder only after Calendar acknowledges the write. Add **Open in calendar**, **Edit reminders**, **Remove from calendar**, and missing-event recovery. Keep input on retry, distinguish denied access from offline and retryable errors, and maintain working booking screens with Calendar unavailable.
- [ ] Run browser checks with a viewer and editor. Open the same booking on two accounts, edit one reminder, and verify the other event and offsets are unchanged.

### Task 5 — Report booking outcomes and verify the release

**Files** `editors.js`, `plan.js`, `screens/journey.js`, `screens/reminders.js`, `strings.js`, the Phase 6 migration and pgTAP file, and `IMPLEMENTATION.md`.

- [ ] Add the secure **Open booking website** action for existing HTTPS booking URLs and allow editors to set the URL in the booking form. Add a version-checked **Sold out** update to `sold_out_reported_at` that leaves a to-do in place. **Remind me again** edits the owner's personal check time and leaves the booking opening time intact.
- [ ] Wire **Booked it** through the existing booking editor and per-traveler code path. Flag reminders for review when the booking date or opening changes, when the booking is deleted, or when it becomes booked. For **Booked it**, attempt cleanup only for the reporting person's Calendar event after the booking commits. Keep its cleanup row actionable if the provider call fails or consent is unavailable. Test that someone else's reminder never becomes a provider delete request.
- [ ] Run `node --test tests/*.test.mjs`, `sh scripts/build.sh`, and the pgTAP suite. Check the permission and Calendar exit criteria with two authorized test calendars. Use a registered OAuth origin and the separate Calendar connection.
- [ ] Prepare the OAuth verification evidence from §8.3, including the privacy policy, scope explanations, and the actual data flow. Coordinate any external submission with the project's Google Cloud owner.

## Provider references

- [Google Calendar event fields](https://developers.google.com/workspace/calendar/api/v3/reference/events)
- [Google Calendar insert and scopes](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)
- [Google Identity Services browser token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model)
