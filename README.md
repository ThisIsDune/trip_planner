# Trip Manager

A browser-based hub for trips, bookings, itineraries, tickets, and budgets.

## Progress

Phases are defined in [IMPLEMENTATION.md §9](IMPLEMENTATION.md#9-implementation-phases).

| Phase | Status | Notes |
| --- | --- | --- |
| 0. Groundwork | ✅ Done (2026-12-29) | Pilot on Cloudflare Pages and Supabase, Google sign-in verified on desktop and iPhone, Calendar and storage spikes recorded, open questions decided. Pending: the 8-day iPhone storage revisit (around 2027-01-06). |
| 1. Shell and design system | ✅ Done | Path routes, per-screen modules, design tokens, My trips, sheets, not-available page. |
| 2. Accounts, trips and sharing | ✅ Done (2026-12-29) | Migration applied to the pilot, 52 of 52 policy tests pass, and the two-account exit check passed on the preview. Shared trips, Who's going with roles and invite links, `/join`, revision polling, conflict handling, per-account cache. |
| 3. Itinerary, ideas and maps | ✅ Done (2026-12-29) | Stops, ideas and booking records on the server. Stop details, Move (with the ticket-date check), Remove (keep as idea), Set location, reorder, Save an idea, Choose a day, trip-date shrink preview, and draft import into shared trips. Migration applied to the pilot, all policy checks pass (52 + 45), and the two-browser exit check passed on production using `tests/fixtures/phase3-check-trip.json`. |
| 4. Bookings, imports and tickets | ✅ Done (2026-12-30) | Booking editing for editors, booking details with staged files and Save, ticket files in a private bucket (PDF, PNG, JPEG, WebP up to 10 MB, checked by content), Save offline, header offline readiness, confirmation import from any site (paste or Gmail) that completes a to-do in place, attaching a ticket marks a to-do booked. Migration applied to the pilot, all 124 policy checks pass, and the two-browser exit check passed on the preview. |
| 5. Expenses and settlement | Not started | |
| 6. Reminders and booking outcomes | Not started | |
| 7. Migration and pilot release | Not started | Gate for general invites. |

## Run locally

Use Node.js 22 or later. From this folder, run `node server.mjs` and open [Trip Manager](http://127.0.0.1:5173). Use the same browser profile and URL to reopen your saved trips. Run `node --test tests/*.test.mjs` for the unit tests.

Once **Ready offline** appears, the app can reopen without a network connection. Attach PDF tickets and QR screenshots to a booking, then open them from Bookings or from its linked itinerary entry. Trip data and attachments are stored in this browser. Clearing site data removes them.

## Hosted pilot setup (Phase 0)

Run `scripts/phase0-wizard.sh` from this folder. It walks you through creating the Supabase project, the Cloudflare Pages project (build command `sh scripts/build.sh`, output `dist`), and the Google Cloud OAuth client. It writes the public values to `config.js` and the private ones to `.env`, which git ignores. Then open `/account` to check that Sign in with Google works.

## Shared trips (Phase 2)

Sign in with Google from **My trips** or **Account**. Trips you create while signed in are stored in Supabase and can be shared. Trips created before signing in stay on this device, marked **On this device**, until the Phase 7 migration.

- **Invite:** open **Who's going**, choose **Can view** or **Can edit**, and select **Copy invite link**. Each link works once, for one traveler, and expires after 7 days. Unused links can be revoked.
- **Join:** the traveler opens the link, signs in, and selects **Join trip**.
- **Roles:** the organizer can change a traveler's role or remove them. Editors can edit trip details. Viewers can only read.
- **Sync:** open trips refresh every 10 seconds while visible, and on focus and reconnect. If two people edit the same trip details, the second save shows a conflict, keeps the input, and saves over the first only when submitted again.
- **Planning together (Phase 3):** editors add, move, reorder and remove stops, save ideas and add them to a day. Viewers see the same plan read-only. Scheduling an idea twice, even from two devices at once, creates one stop.
- **Bookings and tickets (Phase 4):** editors add, edit, import and delete bookings and attach ticket files. Attaching a ticket to a to-do marks it booked. Everyone on the trip can open them. Files open from the server and are kept on the device after opening; **Save offline** keeps a copy for offline use. On iPhone, add the app to the Home Screen to keep saved tickets reliably. The header shows **Ready offline** only when the trip and every saved ticket are on the device; tap it to see what is missing. Bookings no longer carry a cost; spending goes in Expenses.
- **Expenses and settling up (Phase 5):** editors add what someone paid, split equally or by exact amounts, and choose who is included. **Balances** shows, per currency, what each traveler gets back or owes; currencies are never converted. **Settle up** suggests the fewest payments, and **Record payment** asks for confirmation first. The app never sends money. A recorded payment can be reversed, which adds a reversal entry and keeps the original. Viewers see everything read-only. Device trips have no travelers to split with, so their Expenses tab shows earlier entries read-only and explains that the ledger needs a shared trip. The budget views are gone.

Database changes live in `supabase/migrations/`. Apply them with `supabase db push --remote`, which needs the database password from `.env`. Run the policy tests with `sh scripts/test-db.sh`. It needs no Docker, unlike `supabase test db`, and runs each file in a transaction that is aborted, so nothing is saved.

## Import an itinerary from ChatGPT

Ask ChatGPT to turn your itinerary into version 1 Trip Manager JSON using this structure. In **My trips → New trip → Import an itinerary**, paste the JSON or upload the file, then choose **Preview trip**. Review the preview and click **Create trip**.

```json
{
  "version": 1,
  "title": "Milan and Venice",
  "destination": "Italy",
  "start": "2027-05-10",
  "end": "2027-05-14",
  "currency": "EUR",
  "stops": [
    {"ref": "duomo", "title": "Milan Cathedral", "date": "2027-05-10", "time": "09:00", "city": "Milan", "latitude": 45.4642, "longitude": 9.1916},
    {"ref": "hotel", "title": "Hotel check-in", "date": "2027-05-12", "city": "Venice"},
    {"ref": "cafe", "title": "Find a café"}
  ],
  "bookingTasks": [
    {"title": "Book a Venice hotel", "category": "stay", "stopRef": "hotel", "bookingStart": "2027-05-12", "bookingEnd": "2027-05-14"}
  ]
}
```

Use unique stop references and ISO dates. A stop without a date becomes an idea in **Idea Hub**, where **Add to day** schedules it. Stops can also carry an address and notes. Include both coordinates when known. Booking task categories are `transport`, `stay`, and `attraction`. A task can use a `stopRef` or an itinerary `date`. Optional `bookingStart` and `bookingEnd` describe the reservation itself.

For a stop without coordinates, open **Set location**, search its public place name or address, and confirm a candidate. Coordinates can also be entered manually. The basemap uses [OpenStreetMap](https://www.openstreetmap.org/copyright), and user-triggered place lookup uses [Photon](https://github.com/komoot/photon#demo-server). Both require internet access. The itinerary and saved pins’ coordinates remain available offline.

## Connect Gmail for booking import

1. Create a dedicated project or select the Trip Manager project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) in that project.
3. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), complete Branding and select **External** under Audience for a personal Gmail account. Keep the app in **Testing** and add the Gmail address you want to connect as a test user. In **Data Access**, add the scope `https://www.googleapis.com/auth/gmail.readonly`.
4. In **Clients**, create a **Web application** OAuth client. Under **Authorized JavaScript origins**, add `http://127.0.0.1:5173`. If you also use localhost, add `http://localhost` and `http://localhost:5173`. Open Trip Manager using the same origin each time to keep access to the existing trip data.
5. In Trip Manager, open **Bookings → + Booking → Import**. Under **Google OAuth setup**, paste the **Client ID** and save. Click **Connect Gmail**, select your test account, and grant read access. Select a result to fill the booking, then review and save.

This setup uses Google's browser token flow and requires neither a client secret nor a redirect URI. The client ID stays in browser settings. The access token stays in memory and expires, so a reload or expiry may require reconnecting. Gmail search reads matching provider messages to find reservation dates. It lists confirmations whose reservation dates overlap the trip. Use **Search older emails** to continue through older matches. Gmail search needs internet access. **Paste a confirmation** remains available offline.

See [PLAN.md](PLAN.md) and [IMPLEMENTATION.md](IMPLEMENTATION.md) for scope and engineering design, and [RELEASE.md](RELEASE.md) for environments and the release process. The visual design is [design/Phone.html](design/Phone.html).
