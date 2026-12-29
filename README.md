# Trip Manager

A browser-based hub for trips, bookings, itineraries, tickets, and budgets.

## Run locally

Use Node.js 22 or later. From this folder, run `node server.mjs` and open [Trip Manager](http://127.0.0.1:5173). Use the same browser profile and URL to reopen your saved trips. Run `node --test tests/*.test.mjs` for the unit tests.

Once **Ready offline** appears, the app can reopen without a network connection. Attach PDF tickets and QR screenshots to a booking, then open them from Bookings or from its linked itinerary entry. Trip data and attachments are stored in this browser. Clearing site data removes them.

## Hosted pilot setup (Phase 0)

Run `scripts/phase0-wizard.sh` from this folder. It walks you through creating the Supabase project, the Cloudflare Pages project (build command `sh scripts/build.sh`, output `dist`), and the Google Cloud OAuth client. It writes the public values to `config.js` and the private ones to `.env`, which git ignores. Then open `/account` to check that Sign in with Google works.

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

See [PLAN.md](PLAN.md) and [IMPLEMENTATION.md](IMPLEMENTATION.md) for scope and engineering design. The visual design is [design/Phone.html](design/Phone.html).
