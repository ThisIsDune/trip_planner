# Itinerary band: decisions

What's been decided for showing flights, stays and car rentals in the itinerary. Newest decisions last. Mockups are in this folder.

## Decided

1. **The band holds every booking that happens at a time.** Flights, hotel check-in and check-out, and car pick-up and return show in a band under the date strip. They don't appear in the day plan rows or the dark day card, which stay about your stops. (itinerary-multiday.html, option C, then itinerary-band.html)
2. **Car rentals show only on pick-up and return days.** (itinerary-band.html)
3. **Flights are in the band too.** A group can arrive and leave on different flights, and a traveler can join a day late. (itinerary-band-flights.html)
4. **Band layout: #2 Timeline.** It's a short rail in time order, with the time on the left. A small note between lines gives the wait, like "2h 35m after the first landing". Your own flight's dot is lime. Faces show who is on each flight. (itinerary-band-flights.html, design 2)
5. **Flight title: the flight number and landing airport only**, like "BA 2584 VCE". The rest is in the details. (itinerary-band-details.html)
6. **Hotels show only on check-in and check-out days**, like car rentals. There are no "Night 3 of 6" lines, and there's no band on a day without a timed booking. (itinerary-band-details.html)
7. **Flight lines in the band show faces, not names**: "🛬 Lands:" followed by the travelers' avatars, with the flight ("BA 2584 VCE") underneath. (itinerary-band-details.html)
8. **Tapping a band item opens that booking's details.** (itinerary-band-details.html)
9. **Details sheet: #2 Journey.** It has a header with the title and kind, then the two ends side by side (LHR → VCE, or 3pm → 11am) with the flight time, nights or rental days on the line between them. Then who's on it, the confirmation, and the actions (open or attach the file, Edit, Delete). (itinerary-band-details.html, "Details: 2. Journey, personal")
10. **Confirmation and boarding pass are personal on flights.** Each traveler sees their own confirmation code and their own boarding pass. Maya sees hers and you see yours. Someone not on the flight sees no personal rows, and gets a link to their own flight. Hotels and cars keep one shared confirmation and file.
11. ~~**Travelers on the same flight can open each other's boarding passes**, for example when someone's phone dies. The pop-up gets an "Others on this flight" row. Travelers who aren't on the flight can't see the passes.~~ Superseded by 26.
12. **Delete on a shared flight removes only you.** The button reads "Remove me from this flight". The flight is deleted once nobody is left on it. Someone not on a flight can Edit it but gets no Delete or Remove (my call, to keep a flight from being deleted out from under the people on it).
13. **Edit on a shared flight changes it for everyone.** Flight number, times and airports are shared. Confirmation and boarding pass stay personal.
14. **Flights store a departure airport and time.** The form and the importer fill them. The band still shows only the landing airport.
15. **Times are always 12-hour**, like 3pm and 10:30am, in both languages and across the whole app, replacing today's 24-hour times.
16. **For a car, "Who's on it" is everyone in the car**, as for flights. It defaults to everyone on the trip.

17. **Viewers can't edit anything**, including their own confirmation code and boarding pass.
18. ~~**An editor or organizer on a flight can set the code and pass for anyone on it.** Editors not on the flight can't.~~ Superseded by 26.
19. **Date-only bookings still show in the band**, with an empty time column after the timed items.
20. ~~**An imported flight's confirmation code becomes every listed traveler's code.** Each can change theirs later. Existing flight codes move to everyone on the flight.~~ Superseded by 26.
21. **Time zones (my call):** times are local to each airport. The flight duration comes from a built-in airport time-zone list and is hidden when an airport isn't on it.
22. **Removed members (my call):** they come off every booking, and their personal codes and passes are deleted. A flight left with nobody on it is deleted.
23. **PLAN.md and IMPLEMENTATION.md get updated** to the new privacy rule for flights.

24. **Trains and ferries go into the band**, with "Departs:" and "Arrives:", 🚆 and ⛴. **Timed attraction tickets stay in the day plan.**
25. **Trains and ferries work like flights (my call):** travelers, a personal code and ticket, Remove me, and Others on this train. The title is the number plus the arrival station or port. There's no duration, since stations have no time zone.

26. **Each traveler sees and edits only their own code and pass (2026-12-30, after the final review).** What's shared is the journey itself: number, places, times and who's on it. Anyone who can edit may add themselves to a flight, but that shows them only their own code and pass. For example, I'm on the same flight as Maya, and I see and edit only my own pass and code, not hers. "Others on this flight" shows names and faces only. An imported code becomes only the importer's own code, and an importer who isn't on the journey is asked to tick themselves or clear the code. Taking a traveler off a booking still deletes their code and pass on the server. Supersedes 11, 18 and 20. Migration `20270104120000_traveler_privacy.sql`.
27. **A shared journey is deleted only by its sole traveler** (from the final review). The server enforces the same rule as the Delete button. Anyone else on it uses Remove me, and an editor who isn't on it gets neither. Other bookings keep the editor rule.

**Status: built** (commits 616d8dc..ec5223d on feature/itinerary-band, plus the final-review fixes). The migration is `supabase/migrations/20270103120000_booking_travelers.sql`.

Full design: docs/superpowers/specs/2026-12-30-itinerary-band-design.md

## Needed to build this

- **Who's on a booking.** A booking stores a party size, not travelers. Faces need a list of travelers on each booking. It defaults to everyone. This is a database change.
- **Times on bookings.** Start and end times already exist in the database but aren't shown or saved by the app. The booking form gets a time next to each date.
- **Per-traveler confirmation and file.** Each traveler on a booking gets their own confirmation code and ticket file. This builds on "who's on a booking".
- **Importer.** Read times (check-in from 15:00, lands 09:05) and the landing airport code from confirmations.

28. **Anyone on a journey, or the organizer, deletes it for everyone (2026-12-31).** Delete sits next to Remove me, and its prompt says it's for everyone and deletes their tickets. Editors not on it still get Edit only, and viewers get nothing. Supersedes 12 and 27. Migration `20270108120000_booking_delete_by_traveler.sql`.

## Open

- Nothing.
