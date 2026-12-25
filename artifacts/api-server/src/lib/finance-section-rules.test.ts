import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFinanceSectionAction, resolveFinanceSection } from "./finance-section-rules";

const start = new Date("2030-01-01T00:00:00Z");
const during = new Date("2030-01-20T00:00:00Z");
const after = new Date("2030-02-05T00:00:00Z");

test("new owners start hidden while existing accounts keep their section", () => {
  assert.equal(resolveFinanceSection(null, true).visible, false);
  assert.equal(resolveFinanceSection(null, false).visible, true);
  assert.equal(resolveFinanceSection(null, false).grantsAccess, false);
});

test("the first activation is a 30 day trial that hides itself when it ends", () => {
  const trial = applyFinanceSectionAction(null, "enable", start)!;
  assert.equal(trial.trialEndsAt, "2030-01-31T00:00:00.000Z");
  assert.equal(resolveFinanceSection(trial, true, during).state, "trial");
  assert.equal(resolveFinanceSection(trial, true, after).state, "trial_expired");
  assert.equal(resolveFinanceSection(trial, true, after).visible, false);
});

test("disabling never resets the trial and an expired trial cannot be repeated", () => {
  const trial = applyFinanceSectionAction(null, "enable", start)!;
  const off = applyFinanceSectionAction(trial, "disable", during)!;
  assert.equal(resolveFinanceSection(off, true, during).visible, false);
  assert.equal(applyFinanceSectionAction(off, "enable", during)!.trialEndsAt, trial.trialEndsAt);
  assert.equal(applyFinanceSectionAction(off, "enable", after), null);
  assert.equal(applyFinanceSectionAction(trial, "enable", after), null);
});

test("approval keeps the section on permanently until it is disabled", () => {
  const trial = applyFinanceSectionAction(null, "enable", start)!;
  const approved = applyFinanceSectionAction(trial, "approve", after)!;
  assert.equal(resolveFinanceSection(approved, true, new Date("2040-01-01")).state, "approved");
  const off = applyFinanceSectionAction(approved, "disable", after)!;
  assert.equal(resolveFinanceSection(off, false, after).visible, false);
  assert.equal(applyFinanceSectionAction(off, "enable", after), null);
});
