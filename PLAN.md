# Trip Manager

Build a personal trip hub that answers three questions at a glance. What still needs booking? What’s planned each day? How much is left in the budget? The first release is a responsive web app that the traveler can reopen in the same browser, including when offline after setup.

## First release

- **My Trips.** Create and edit trips, then open any trip to see its dates, upcoming itinerary, booking progress, and budget.
- **Itinerary.** Organize stops by date, reorder stops within a day, and move them between days. Show linked bookings alongside the relevant day or stop.
- **Bookings.** Track transportation, accommodation, and attraction tickets as **To book** or **Booked**. Open confirmations and ticket files from the booking or the linked itinerary entry.
- **Offline tickets.** Save PDFs and QR screenshots on the device. Once the app is ready offline, reopen it and view saved tickets in the same browser without a connection.
- **Budget.** Set a trip budget and record additional expenses. Booking costs count automatically and exactly once. Choose one currency per trip and enter converted amounts for purchases paid in another currency.
- **Language.** Start in English and offer Simplified Chinese (简体中文). Remember the choice, localize interface text and formatting, and preserve trip names and notes as entered.

## Trip drafts and daily maps

Plan a trip in ChatGPT, bring it into Trip Manager as a new editable trip, and use the app to finish booking and adjust the itinerary as plans change.

- **Trip draft.** Import a plan with the destination, trip dates, cities, daily stops, and notes. Review it before creating a trip. Keep tentative or unscheduled ideas visible without assigning them a date the traveler did not supply.
- **Booking to-dos.** Start with placeholders for things still to arrange, such as a hotel, a car rental, or an attraction ticket. Bring in an existing confirmation as it becomes available and use it to complete the matching to-do. Review the proposed match and reservation details before saving.
- **Daily itinerary map.** Show numbered pins for the selected day alongside the stop details in **Itinerary**. Each pin uses the same number as its stop. Keep stops with missing or ambiguous locations in the itinerary so they can be resolved later.
- **Changes after import.** Add, remove, reorder, or reschedule stops as plans change. Moving a stop carries its booking link with it. Removing a stop keeps its bookings, tickets, and costs in the trip so the traveler can reassign or explicitly remove them.

### ChatGPT handoff

Start with a reviewed paste or file import. When ChatGPT has browser access to Trip Manager, it can fill the import form for the traveler to review. The traveler confirms before the app creates the trip.

### Trip workflow

```mermaid
flowchart TD
    A["Plan in ChatGPT or paste an existing itinerary"] --> B["Prepare a Trip Manager draft"]
    B --> C["Paste or upload in My trips"]
    C --> D["Review dates, stops, and booking to-dos"]
    D -->|Needs changes| C
    D -->|Confirm| E["Create the trip"]
    E --> F["Pick a day in Itinerary"]
    F --> G["View numbered pins beside stop details"]
    G --> H["Add, move, reorder, or remove stops"]
    H --> F
    E --> I["Review booking to-dos"]
    I --> J["Import or enter a confirmation"]
    J --> K{"Does it match a to-do?"}
    K -->|Yes| L["Complete the existing to-do"]
    K -->|No| M["Review and add a separate booking"]
    L --> N["See the booking in the itinerary and budget"]
    M --> N
```

### What counts as done for this phase

Create a trip from a sample two-city itinerary with daily stops, an undated idea, and a hotel to-do. Match the pins to the stops on the selected day, then correct an ambiguous location. Attach a hotel confirmation to the existing to-do and verify the cost appears once. Move or remove a stop and check that the map updates and any linked booking remains accessible.

## Design direction

Use a chronological route as the main navigation within a trip. On a phone, the traveler should be able to find the day’s hotel or ticket from the itinerary. On desktop, keep booking progress and the budget close to the route for planning. Take inspiration from the RedNote screenshots’ destination photography, date-based itinerary, and quick ticket access. Use an original layout and visual identity.

## Storage and future Apple app

Trip records and ticket files live in the current browser. Clearing the app’s site data removes them. Keep the trip model and budget rules independent of browser APIs so a future Apple app can use the same data format and behavior. Plan migration to the Apple app as a later step. Supported Apple devices, distribution, and cross-device sync can be decided during that phase.

## What counts as done

Create two trips and confirm their data stays separate. Link a train booking and its ticket to a stop, move the stop to another day, and find the ticket on the new day. Verify that booking costs update the budget once per booking. Switch to Simplified Chinese and reopen the app to confirm the choice persists. With the connection disabled, reopen the app in the same browser and view a saved PDF and a QR screenshot.

See [IMPLEMENTATION.md](IMPLEMENTATION.md) for proposed layouts, data rules, and the build sequence.
