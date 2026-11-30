---
name: Global versus private seasons
description: Product boundary between centrally managed seasons and owner-created seasons in properties and services.
---

Keep centrally managed seasons separate from owner-created seasons, in both properties and services. Administration controls each global season's shared name and date range; owners must not turn selecting a public season into an independently editable private copy. Each property controls whether it is enabled and stores its own morning, evening, full-day, and optional per-date prices on the property-season association. Service owners can register an approved public season or create a custom season with their own name and dates.

**Why:** The user requested the same public/custom choice for service owners as for properties. Copying global definitions into private seasons would make later admin edits inconsistent across products. Storing owner-specific settings on an association keeps shared definitions centrally controlled.

**How to apply:** Read public names and dates from their current administrative definitions; removing a service's registration must not remove the public definition. Customer property calendars use active global seasons and honor per-property opt-outs. Property booking pricing checks owner-created seasons first, then enabled priced global seasons, then the property's base prices. A service season must never automatically rewrite an existing appointment's amount.

The guest homepage's official seasons catalog requires explicit owner opt-in for at least one approved, active property or service activity. Only current/upcoming active central definitions qualify; private seasons never become homepage cards. No qualifying definition means no section or empty placeholder.

**Why:** The user requested official early-booking seasons separately from ordinary search and owner-private calendars. An absent property association is not evidence that an owner opted into the official homepage campaign, even though ordinary calendars historically display central seasons unless explicitly opted out.

**How to apply:** Keep homepage eligibility separate from general calendar season lists. Check every selected day against actual bookings, cleaning buffers, pauses, service closures and capacity, not merely availability mirrors. Use the Saudi server's day boundary for seasonal selections so guests abroad cannot select a server-past date. Preserve normal property pricing precedence and offer calculations.

Service-season search quotes apply the chosen registration's multiplier and existing item offers, but remain estimates for one catalog-item unit on each selected day, not confirmed bookings or financial entries.

**Why:** The new public season search needs meaningful season prices without changing ordinary service appointments, historical amounts or owner-confirmed charging.

**How to apply:** State the unit and estimate clearly; do not silently turn multiple selected dates into one continuous reservation or automatically reprice stored appointments.

Official season cards must represent genuine owner inventory, not review demonstrations. Approving a design does not approve carrying its Preview dataset into a release.

**Why:** The user explicitly required removal of the reviewed season/property/activity fixtures before the approved GitHub release, without touching real owner records.

**How to apply:** Remove only provenance-verified fixture records after checking for shared registrations, real activity and media. Preserve genuine central definitions and owner data; never use broad name-based deletes or a table-reset demo seeder. Keep legitimate system catalog initialization separate from demonstration inventory.

Guest season searches require both region and city, chosen from locations represented by eligible participants in that season. Property and service catalogs remain independent; equivalent display locations can be combined for the guest, but catalog IDs must never be reused across products. Do not guess a region for an ambiguous legacy city name.

**Why:** The user required the normal region→city hierarchy and prohibited unrelated locations or cross-city results in seasonal search.

**How to apply:** Enforce the pair in the API as well as the UI. Default the seasonal calendar to single-day replacement/toggle-off, with an explicit multi-day mode and clear-selection action.

The season-specific calendar shows all season days in one chronological view, with both dates per day and subtle month-transition labels. Multi-day selection means an inclusive continuous range chosen by start and end, even across Hijri or Gregorian month/year boundaries.

**Why:** The user found separate monthly views confusing for holidays split between two months and explicitly requested a unified view and smooth continuous-period selection.

**How to apply:** Keep this interaction specific to guest season pages; do not change ordinary booking or owner calendars. Calendar-system switching preserves the selected ISO dates; clearing also resets any pending range start. Do not fabricate inventory or modify real seasons merely to demonstrate a month boundary.

Quick day filters in long seasons affect visibility only, not the selected continuous range. A range selected between two visible weekend dates still includes every intervening weekday for availability and pricing.

**Why:** The user requested easier browsing of long seasons while retaining the continuous-period interaction. Silently dropping hidden days would misrepresent both the requested stay and its price.

**How to apply:** Preserve selected dates and pending range starts when filtering; clearly warn when selected days are hidden. Saudi weekend filtering uses Friday and Saturday. Keep short-season cards comfortable and limit scrolling in the compact long-season view.