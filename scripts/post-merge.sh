#!/bin/bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

CI=true pnpm install --frozen-lockfile --prefer-offline
pnpm run typecheck:libs

# Do not run drizzle-kit push here: legacy database objects are not all
# represented in Drizzle, and push can prompt to truncate or drop real data.
# Database changes must be applied as reviewed, narrowly scoped migrations
# by the task that owns the schema change, not inferred during every merge.

# Reviewed, additive and idempotent; never changes an existing feature toggle.
pnpm --filter @workspace/scripts exec tsx src/migrate-photography.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-photography-receipt-uploads.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-owner-services.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-photography-service-targets.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-property-offers.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-provider-catalog.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-quick-sales.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-support-messages.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-booking-checkout.ts
pnpm --filter @workspace/scripts exec tsx src/migrate-service-subcategories.ts
