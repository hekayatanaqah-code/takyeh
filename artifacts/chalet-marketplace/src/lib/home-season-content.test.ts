import test from "node:test";
import assert from "node:assert/strict";
import { HOME_SEASON_DEFAULTS, HOME_SEASON_CONTENT_FIELDS, resolveHomeSeasonContent } from "./home-season-content";

test("missing season content has Arabic defaults", () => {
  const content = resolveHomeSeasonContent();
  assert.equal(content.badge, HOME_SEASON_DEFAULTS.home_seasons_badge);
  assert.equal(content.title, "احجز أيامك في المواسم والأعياد مبكراً");
  assert.equal(content.description, HOME_SEASON_DEFAULTS.home_seasons_description);
});

test("custom texts are independent and trimmed", () => {
  assert.deepEqual(resolveHomeSeasonContent({
    home_seasons_title: "  خطط لإجازتك المقبلة  ",
    home_seasons_description: "الوصف المخصص\nالسطر الثاني",
  }), {
    badge: HOME_SEASON_DEFAULTS.home_seasons_badge,
    title: "خطط لإجازتك المقبلة",
    description: "الوصف المخصص\nالسطر الثاني",
  });
});

test("empty, whitespace and invalid values restore each default", () => {
  for (const value of ["", "  \n\t ", null, 42, undefined]) {
    assert.deepEqual(resolveHomeSeasonContent(Object.fromEntries(
      HOME_SEASON_CONTENT_FIELDS.map(field => [field.key, value]),
    )), resolveHomeSeasonContent());
  }
});

test("default copy fits the editable field limits", () => {
  for (const field of HOME_SEASON_CONTENT_FIELDS) {
    assert.ok(HOME_SEASON_DEFAULTS[field.key].length <= field.maxLength);
  }
});
