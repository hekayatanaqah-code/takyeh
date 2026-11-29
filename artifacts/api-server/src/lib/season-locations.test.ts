import assert from "node:assert/strict";
import test from "node:test";
import { matchesSeasonLocation, resolveSeasonLocation, uniqueSeasonLocations } from "./season-locations";

const regions = [{ id: 1, name: "منطقة القصيم" }, { id: 2, name: "الرياض" }];
const cities = [{ id: 10, name: "بريدة", regionId: 1 }, { id: 11, name: "مدينة مشتركة", regionId: 1 },
  { id: 12, name: "مدينة مشتركة", regionId: 2 }];
test("property legacy city resolves only when unambiguous or explicitly region-scoped", () => {
  assert.deepEqual(resolveSeasonLocation({ city: " بريدة ", region: "القصيم" }, regions, cities), { region: "القصيم", city: "بريدة" });
  assert.equal(resolveSeasonLocation({ city: "مدينة مشتركة" }, regions, cities), null);
  assert.deepEqual(resolveSeasonLocation({ city: "مدينة مشتركة", region: "الرياض" }, regions, cities), { region: "الرياض", city: "مدينة مشتركة" });
  assert.equal(resolveSeasonLocation({ city: "بريدة", region: "الرياض" }, regions, cities), null);
});
test("service catalog identifiers are authoritative and must belong to the same active region", () => {
  assert.deepEqual(resolveSeasonLocation({ city: "اسم قديم", cityId: 10, regionId: 1 }, regions, cities), { region: "القصيم", city: "بريدة" });
  assert.equal(resolveSeasonLocation({ city: "بريدة", cityId: 10, regionId: 2 }, regions, cities), null);
  assert.equal(resolveSeasonLocation({ city: "بريدة", cityId: 999 }, regions, cities), null);
  assert.equal(resolveSeasonLocation({ city: "بريدة" }, [], cities), null);
  assert.equal(resolveSeasonLocation({ city: "بريدة" }, regions, []), null);
});
test("location pairs deduplicate across independent product catalogs without mixing regions", () => {
  const first = { region: "القصيم", city: "بريدة" };
  const other = { region: "الرياض", city: "بريدة" };
  assert.equal(uniqueSeasonLocations([first, { ...first }, null, other]).length, 2);
  assert.equal(matchesSeasonLocation(first, "القصيم", "بريدة"), true);
  assert.equal(matchesSeasonLocation(first, "الرياض", "بريدة"), false);
});
