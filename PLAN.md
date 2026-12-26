# Trip Manager

Build a personal trip hub that answers three questions at a glance. What still needs booking? What’s planned each day? How much is left in the budget? The first release is a responsive web app that the traveler can reopen in the same browser, including when offline after setup.

## First release

- **My Trips.** Create and edit trips, then open any trip to see its dates, upcoming itinerary, booking progress, and budget.
- **Itinerary.** Organize stops by date, reorder stops within a day, and move them between days. Show linked bookings alongside the relevant day or stop.
- **Bookings.** Track transportation, accommodation, and attraction tickets as **To book** or **Booked**. Open confirmations and ticket files from the booking or the linked itinerary entry.
- **Offline tickets.** Save PDFs and QR screenshots on the device. Once the app is ready offline, reopen it and view saved tickets in the same browser without a connection.
- **Budget.** Set a trip budget and record additional expenses. Booking costs count automatically and exactly once. Choose one currency per trip and enter converted amounts for purchases paid in another currency.
- **Language.** Start in English and offer Simplified Chinese (简体中文). Remember the choice, localize interface text and formatting, and preserve trip names and notes as entered.

## Design direction

Use a chronological route as the main navigation within a trip. On a phone, the traveler should be able to find the day’s hotel or ticket from the itinerary. On desktop, keep booking progress and the budget close to the route for planning. Take inspiration from the RedNote screenshots’ destination photography, date-based itinerary, and quick ticket access. Use an original layout and visual identity.

## Storage and future Apple app

Trip records and ticket files live in the current browser. Clearing the app’s site data removes them. Keep the trip model and budget rules independent of browser APIs so a future Apple app can use the same data format and behavior. Plan migration to the Apple app as a later step. Supported Apple devices, distribution, and cross-device sync can be decided during that phase.

## What counts as done

Create two trips and confirm their data stays separate. Link a train booking and its ticket to a stop, move the stop to another day, and find the ticket on the new day. Verify that booking costs update the budget once per booking. Switch to Simplified Chinese and reopen the app to confirm the choice persists. With the connection disabled, reopen the app in the same browser and view a saved PDF and a QR screenshot.

See [IMPLEMENTATION.md](IMPLEMENTATION.md) for proposed layouts, data rules, and the build sequence.
