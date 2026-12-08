import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  isDatabaseUnavailableError,
  isMaintenanceMode,
  maintenanceApiMiddleware,
  renderMaintenanceHtml,
  serverErrorHandler,
} from "./maintenance";

test("isMaintenanceMode reads MAINTENANCE_MODE without database access", () => {
  assert.equal(isMaintenanceMode({}), false);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: "false" }), false);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: "0" }), false);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: "true" }), true);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: " 1 " }), true);
  assert.equal(isMaintenanceMode({ MAINTENANCE_MODE: "ON" }), true);
});

test("isDatabaseUnavailableError detects PostgreSQL and socket outages including wrapped causes", () => {
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error("boom"), { code: "ECONNREFUSED" })), true);
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error("shutdown"), { code: "57P01" })), true);
  assert.equal(isDatabaseUnavailableError(new Error("wrap", { cause: { code: "08006" } })), true);
  assert.equal(isDatabaseUnavailableError(new Error("Connection terminated unexpectedly")), true);
  assert.equal(isDatabaseUnavailableError(new Error("Validation failed")), false);
  assert.equal(isDatabaseUnavailableError(null), false);
});

test("renderMaintenanceHtml includes the approved Takyeh logo, Arabic message and retry button", () => {
  const html = renderMaintenanceHtml();
  assert.match(html, /dir="rtl"/);
  assert.match(html, /\/images\/splash-logo\.webp/);
  assert.match(html, /نواجه حالياً مشكلة مؤقتة أو صيانة في النظام، وسنعود إليكم قريباً/);
  assert.match(html, /إعادة المحاولة/);
});

test("maintenanceApiMiddleware and serverErrorHandler return clean 503/500 responses", async () => {
  const app = express();
  app.use("/api", maintenanceApiMiddleware);
  app.get("/api/healthz", (_req, res) => { res.json({ status: "ok" }); });
  app.get("/api/db-down", () => { throw Object.assign(new Error("db down"), { code: "ECONNREFUSED" }); });
  app.get("/api/crash", () => { throw new Error("unexpected"); });
  app.get("/page-crash", () => { throw Object.assign(new Error("db down"), { code: "57P03" }); });
  app.use(serverErrorHandler);

  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const prev = process.env.MAINTENANCE_MODE;
  try {
    delete process.env.MAINTENANCE_MODE;
    const dbRes = await fetch(`${base}/api/db-down`);
    assert.equal(dbRes.status, 503);
    assert.equal(dbRes.headers.get("x-takyeh-status"), "unavailable");
    assert.equal((await dbRes.json() as { code: string }).code, "DATABASE_UNAVAILABLE");

    const crashRes = await fetch(`${base}/api/crash`);
    assert.equal(crashRes.status, 500);
    assert.equal(crashRes.headers.get("x-takyeh-status"), "unavailable");
    assert.equal((await crashRes.json() as { code: string }).code, "INTERNAL_SERVER_ERROR");

    const htmlRes = await fetch(`${base}/page-crash`, { headers: { accept: "text/html" } });
    assert.equal(htmlRes.status, 503);
    assert.match(await htmlRes.text(), /splash-logo\.webp/);

    process.env.MAINTENANCE_MODE = "true";
    assert.equal((await fetch(`${base}/api/healthz`)).status, 200);
    const maintRes = await fetch(`${base}/api/db-down`);
    assert.equal(maintRes.status, 503);
    assert.equal(maintRes.headers.get("x-takyeh-status"), "maintenance");
    assert.equal((await maintRes.json() as { code: string }).code, "MAINTENANCE_MODE");
  } finally {
    if (prev === undefined) delete process.env.MAINTENANCE_MODE;
    else process.env.MAINTENANCE_MODE = prev;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
