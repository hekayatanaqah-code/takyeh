import { eq, inArray } from "drizzle-orm";
import { db, globalSeasonsTable, serviceSeasonsTable } from "@workspace/db";
import type { ServiceSeasonPriceRule, ServiceSeasonPricing } from "@workspace/db";

export interface PricedSeason {
  id: number;
  globalSeasonId: number | null;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  multiplier: string;
  pricing: ServiceSeasonPricing | null;
}

/** Price in halalas after a season rule. */
export function applySeasonRule(baseCents: number, rule: ServiceSeasonPriceRule): number {
  const value = Math.round(rule.value * 100);
  switch (rule.type) {
    case "price": return value;
    case "increase_amount": return baseCents + value;
    case "decrease_amount": return baseCents - value;
    case "increase_percent": return Math.round(baseCents * (1 + rule.value / 100));
    case "decrease_percent": return Math.round(baseCents * (1 - rule.value / 100));
  }
}

/**
 * The price of one catalog item on a day, before offers. Only an explicit season
 * rule changes it; the provider's own seasons come before central ones.
 */
export function serviceSeasonPrice(item: { id: number; price: string }, seasons: PricedSeason[], day: string) {
  const baseCents = Math.round(Number(item.price) * 100);
  const covering = seasons
    .filter(season => season.isActive && season.startDate <= day && day <= season.endDate)
    .sort((a, b) => Number(a.globalSeasonId !== null) - Number(b.globalSeasonId !== null) || b.id - a.id);
  for (const season of covering) {
    const rule = season.pricing?.items[String(item.id)];
    if (!rule) continue;
    const cents = applySeasonRule(baseCents, rule);
    // A later cut to the regular price must never turn a discount into a free item.
    if (cents > 0) return { price: cents / 100, seasonName: season.name };
  }
  return { price: baseCents / 100, seasonName: null };
}

/** Seasons per provider with central names, dates and status taken from administration. */
export async function loadServiceSeasons(providerIds: number[]): Promise<Map<number, PricedSeason[]>> {
  const result = new Map<number, PricedSeason[]>();
  if (!providerIds.length) return result;
  const rows = await db.select({ season: serviceSeasonsTable, definition: globalSeasonsTable })
    .from(serviceSeasonsTable)
    .leftJoin(globalSeasonsTable, eq(serviceSeasonsTable.globalSeasonId, globalSeasonsTable.id))
    .where(inArray(serviceSeasonsTable.providerId, providerIds));
  for (const { season, definition } of rows) {
    const merged = definition ? {
      ...season, name: definition.nameAr, startDate: definition.startDate,
      endDate: definition.endDate, isActive: season.isActive && definition.isActive,
    } : season;
    result.set(season.providerId, [...(result.get(season.providerId) ?? []), merged]);
  }
  return result;
}
