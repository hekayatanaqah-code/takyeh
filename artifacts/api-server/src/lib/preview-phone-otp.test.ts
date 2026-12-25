import { test } from "node:test";
import assert from "node:assert/strict";
import { isPreviewPhoneOtpEnabled, issuePreviewPhoneOtp } from "./preview-phone-otp";
import { hashPhoneOtp } from "./phone-otp";

const workspace = {
  PREVIEW_PHONE_OTP: "true", NODE_ENV: "development",
  REPL_ID: "workspace-test", REPLIT_DEV_DOMAIN: "test.replit.dev",
};

test("requires explicit workspace opt-in and fails closed outside development", () => {
  assert.equal(isPreviewPhoneOtpEnabled(workspace), true);
  for (const change of [
    { PREVIEW_PHONE_OTP: "" }, { NODE_ENV: "production" }, { NODE_ENV: "test" },
    { REPL_ID: "" }, { REPLIT_DEV_DOMAIN: "takyeh.sa" },
    { REPLIT_DEPLOYMENT: "1" }, { RENDER: "true" },
  ]) {
    assert.equal(isPreviewPhoneOtpEnabled({ ...workspace, ...change }), false);
  }
  assert.equal(isPreviewPhoneOtpEnabled({}), false);
});

test("preview creates a real expiring hash without contacting WhatsApp", async () => {
  let saved = "";
  const code = await issuePreviewPhoneOtp("0500000000", async (hash, expires) => {
    saved = hash;
    assert.ok(expires.getTime() > Date.now());
    assert.ok(expires.getTime() <= Date.now() + 600000);
  }, true);
  assert.match(code!, /^\d{4}$/);
  assert.equal(saved, hashPhoneOtp(code!));
});

test("preview storage failure never exposes an unpersisted code", async () => {
  await assert.rejects(issuePreviewPhoneOtp("0500000000", async () => {
    throw new Error("storage failed");
  }, true), /storage failed/);
});
