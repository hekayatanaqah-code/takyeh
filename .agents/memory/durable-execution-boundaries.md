---
name: Durable execution metadata boundaries
description: Obtaining UUIDs and live dates when this workspace's durable execution runtime restricts them
---

Use a small self-contained `"use impure"` function for live time and UUID generation, returning serializable metadata to the outer durable scope.

**Why:** This workspace's durable execution runtime rejected direct `crypto.randomUUID()` because `crypto` was unavailable and rejected `Date.now()` as disabled, despite the general tool documentation. Importing `node:crypto` and calculating dates inside an impure function worked.

**How to apply:** Keep the impure function limited to generating the metadata. Call registered tools, including database callbacks, outside it. Pass inputs explicitly across the boundary; do not close over outer variables or move durable callbacks into the impure function.
