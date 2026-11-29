---
name: Component fixture bootstrap
description: Avoid false blank-page failures when testing real exported components in temporary isolated fixtures
---
For a temporary fixture that mounts real application components, use a TSX entry with normal bare React, React DOM and React Query imports. A public HTML bootstrap must initialize React Refresh before dynamically importing the entry.

**Why:** Public HTML fixtures may not receive Vite's usual HTML preamble injection. Guessing optimized dependency URLs, or deriving the React DOM version from React's URL, can produce missing-preamble errors, stale-optimizer HTTP 504s, undefined imports or split React Query contexts even when the actual application works.

**How to apply:** Let Vite resolve every dependency through the TSX entry instead of copying dependency hashes. Set up fetch interception before mounting the real component and keep all fixture data isolated. Remove verification-only fixtures after testing. A page retained for the user's requested Preview review must be explicitly labelled, excluded from Git and deployment, absent from the production bundle and never imported by the real app. Do not treat a fixture bootstrap failure as evidence of an application regression.

An isolated browser-only review page can show the actual seasonal components without recreating cleaned-up database fixtures.

**Why:** After the user-approved removal of demonstration inventory, legitimate eligibility rules can leave no season visible in development. Reviewing layout must not require restoring fake owners or properties to the database.

**How to apply:** Intercept requests only inside that review document, mark its results as examples, and verify that ordinary pages still use real APIs and normal eligibility. Never retain a database seed to make screenshots possible.

Use an ordinary, non-dot-prefixed HTML filename and a complete document with explicit head/body and an external TSX module entry, rather than putting the component bootstrap inline.

**Why:** Vite denies hidden HTML files even under its allowed workspace directory. The preview's HTML instrumentation can also corrupt inline bootstrap scripts in incomplete HTML documents; this is a fixture problem, not a component runtime failure.
