type Region = { id: number; name: string };
type City = { id: number; name: string; regionId: number | null };
export type SeasonLocation = { region: string; city: string };
const clean = (text: string) => text.trim().replace(/\s+/g, " ");
const regionName = (text: string) => clean(text).replace(/^منطقة\s+/, "");

/** Resolve each product against its own catalog. Ambiguous legacy city names are never guessed. */
export function resolveSeasonLocation(
  input: { city: string; region?: string | null; cityId?: number | null; regionId?: number | null },
  regions: Region[], cities: City[],
): SeasonLocation | null {
  const candidates = cities.filter(city => {
    const region = regions.find(row => row.id === city.regionId);
    return !!region
      && (input.cityId != null ? city.id === input.cityId : clean(city.name) === clean(input.city))
      && (input.regionId == null || region.id === input.regionId)
      && (!input.region?.trim() || regionName(region.name) === regionName(input.region));
  });
  if (candidates.length !== 1) return null;
  const city = candidates[0];
  const region = regions.find(row => row.id === city.regionId)!;
  return { region: regionName(region.name), city: clean(city.name) };
}

export function uniqueSeasonLocations(locations: Array<SeasonLocation | null>): SeasonLocation[] {
  const unique = new Map<string, SeasonLocation>();
  for (const location of locations) if (location) unique.set(JSON.stringify(location), location);
  return [...unique.values()].sort((a, b) => a.region.localeCompare(b.region, "ar") || a.city.localeCompare(b.city, "ar"));
}

export function matchesSeasonLocation(location: SeasonLocation | null, region: string, city: string): boolean {
  return !!location && location.region === region && location.city === city;
}
