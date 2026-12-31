# Bookings tab: decisions

What's been decided for the Bookings tab and booking forms. Newest decisions last. The mockup is bookings-tab.html.

## Decided

1. **Rows show a category tile, a detail line and faces.** The tiles use the Expenses "Tinted tiles" style. Flights, trains, ferries and cars each have their own icon, all in transport blue. The detail line reads like "Budget · VCE airport · Jan 23 – Jan 29". The faces show who's on the booking.
2. **The details sheet has no Attach file.** It still opens a saved file. Files are added in Edit. The sheet uses the itinerary band's #2 Journey layout.
3. **Edit and New booking end with Cancel and Save.** Cancel discards changes and goes back. There's no Delete in the form and no Close link. Delete is only on the details sheet.
4. **Design 10, "Pick a kind first", was chosen.** + Booking opens a grid of kinds, and each kind has its own form. There's no Category, Kind, City or "Show in itinerary" field.
5. **List filters: All, To book, Booked.** Saved files is gone. A green "Saved" dot on a row still shows that its file is saved on the phone.
6. ~~**Five kinds: Flight, Train or ferry, Car rental, Stay, Ticket or activity.** From email is the sixth tile, drawn dashed. Train or ferry is one kind with a Train / Ferry switch in the form. Rows still show the train or ferry icon.~~ Superseded by 12.
7. **Guests is a picker of trip members (face toggles).** It replaces both the Guests number and the traveler checklist. A car starts with everyone.
8. **Places replace City.** A stay asks for an address, and the town comes from it. A car asks for pick-up and return places, with the flight's airport suggested. A ticket's Place suggests stops on that day.
9. **Tickets in the itinerary (my call):** a ticket whose Place is a stop shows under that stop. Otherwise it shows in that day's plan at its time, or at the top of the day with no time. A multi-day pass shows on its first day.
10. **Trips nobody has joined yet (user, 2026-12-30):** every form keeps the same faces row, with no Guests number. Until someone joins, the row shows just you and an Invite button that opens trip sharing.
11. ~~**No Other kind (my call):** Ticket becomes "Ticket or activity" and covers lessons, tours and table reservations. It keeps the Attraction category, so there's no database change. Older transport bookings with no kind (a bus or taxi) show the train tile and open the Train or ferry form with neither option picked.~~ Superseded by 12.
12. **Eight tiles in two rows (user, 2026-12-30):** Flight, Train/ferry, Car rental, Stay / Ticket, Restaurant, Other, From email. From email is drawn dashed. Train/ferry stays one kind with a Train / Ferry switch. Restaurant asks for a name, address, date and time, and who the table is for. Other asks for a name and date, and everything else is optional. Restaurant and Other need two new booking categories in the database. Older transport bookings with no kind (a bus or taxi) move to Other. Other's icon is a calendar with a check mark, not three dots, which read as a More menu.

**Status: built** on branch feature/bookings-tab. The migration is `supabase/migrations/20270105120000_booking_kinds.sql`.

## Open

- Nothing.
