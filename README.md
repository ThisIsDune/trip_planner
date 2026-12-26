# Trip Manager

A browser-based hub for trips, bookings, itineraries, tickets, and budgets.

## Run locally

Use Node.js 22 or later. From this folder, run `node server.mjs` and open [Trip Manager](http://127.0.0.1:5173). Use the same browser profile and URL to reopen your saved trips.

Once **Ready offline** appears, the app can reopen without a network connection. Attach PDF tickets and QR screenshots to a booking, then open them from Bookings or from its linked itinerary entry. Trip data and attachments are stored in this browser. Clearing site data removes them.

## Connect Gmail for booking import

1. Create a dedicated project or select the Trip Manager project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) in that project.
3. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), complete Branding and select **External** under Audience for a personal Gmail account. Keep the app in **Testing** and add the Gmail address you want to connect as a test user. In **Data Access**, add the scope `https://www.googleapis.com/auth/gmail.readonly`.
4. In **Clients**, create a **Web application** OAuth client. Under **Authorized JavaScript origins**, add `http://127.0.0.1:5173`. If you also use localhost, add `http://localhost` and `http://localhost:5173`. Open Trip Manager using the same origin each time to keep access to the existing trip data.
5. In Trip Manager, open **Bookings → Add booking → Import**. Under **Google OAuth setup**, paste the **Client ID** and save. Click **Connect Gmail**, select your test account, and grant read access. Select a result to fill the booking, then review and save.

This setup uses Google's browser token flow and requires neither a client secret nor a redirect URI. The client ID stays in browser settings. The access token stays in memory and expires, so a reload or expiry may require reconnecting. Gmail search reads matching provider messages to find reservation dates. It lists confirmations whose reservation dates overlap the trip. Use **Search older emails** to continue through older matches. Gmail search needs internet access. **Paste a confirmation** remains available offline.

See [PLAN.md](PLAN.md) and [IMPLEMENTATION.md](IMPLEMENTATION.md) for scope and design.
