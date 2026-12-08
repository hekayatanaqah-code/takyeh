"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const createRequire = require("module").createRequire;
const pathToFileURL = require("url").pathToFileURL;

const MAINTENANCE_MESSAGE = "نواجه حالياً مشكلة مؤقتة أو صيانة في النظام، وسنعود إليكم قريباً";

function isMaintenanceMode() {
    const raw = String(process.env.MAINTENANCE_MODE || "").trim().toLowerCase();
    return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function renderFallbackMaintenanceHtml() {
    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="theme-color" content="#54204f" />
    <title>منصة تكية — صيانة مؤقتة</title>
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; min-height: 100%; background: #faf8f5; color: #3f2d21; font-family: "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif; }
      .wrap { min-height: 100vh; min-height: 100dvh; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center; }
      .card { width: 100%; max-width: 460px; padding: 40px 28px; border-radius: 24px; background: #ffffff; border: 1px solid #ede4d8; box-shadow: 0 12px 36px rgba(84, 32, 79, 0.06); }
      .brand { position: relative; display: grid; place-items: center; width: 152px; height: 152px; margin: 0 auto 24px; }
      .brand img { position: relative; width: 100%; height: 100%; object-fit: contain; }
      .fallback { position: absolute; font-size: 44px; font-weight: 700; color: #54204f; }
      .brand:has(img:not([data-failed="true"])) .fallback { visibility: hidden; }
      h1 { margin: 0 0 12px; font-size: 20px; font-weight: 700; line-height: 1.75; color: #462343; }
      p { margin: 0 0 28px; font-size: 14px; line-height: 1.85; color: #7c6a5c; }
      button { display: inline-flex; align-items: center; justify-content: center; min-width: 168px; padding: 12px 26px; border: 0; border-radius: 12px; background: #78543d; color: #ffffff; font-family: inherit; font-size: 15px; font-weight: 600; cursor: pointer; }
      button:hover { background: #644532; }
    </style>
  </head>
  <body>
    <main class="wrap" role="alert" aria-live="polite">
      <section class="card">
        <div class="brand">
          <span class="fallback" aria-hidden="true">تكية</span>
          <img src="/images/splash-logo.webp" alt="شعار منصة تكية" width="152" height="152" onerror="this.dataset.failed='true';this.style.visibility='hidden';" />
        </div>
        <h1>${MAINTENANCE_MESSAGE}</h1>
        <p>شكراً لصبركم وتفهمكم</p>
        <button type="button" onclick="window.location.reload()">إعادة المحاولة</button>
      </section>
    </main>
  </body>
</html>`;
}

const root = __dirname;
if (process.env.NODE_ENV !== "production") {
    try {
        require("dotenv").config();
    } catch (e) {}
}

const apiRequire = createRequire(path.join(root, "artifacts/api-server/package.json"));
const express = apiRequire("express");
const app = express();

// API routes, body parsing and OTP persistence belong to the backend.
// Never intercept OTP delivery here: verification uses the database token.

app.disable("x-powered-by");
app.set("trust proxy", 1);

const publicDirectory = path.resolve(root, process.env.FRONTEND_DIST_DIR || "dist");
const maintenanceFile = path.join(publicDirectory, "maintenance.html");
const backendFile = path.join(root, "artifacts/api-server/dist-cloud/cloud.mjs");

let runtime;
let backend;
let state = "starting";
let stopping = false;

function sendMaintenancePage(res, statusKind) {
    res.status(503)
        .set("cache-control", "no-store")
        .set("retry-after", "120")
        .set("x-takyeh-status", statusKind);
    if (fs.existsSync(maintenanceFile)) {
        return res.sendFile(maintenanceFile);
    }
    return res.type("html").send(renderFallbackMaintenanceHtml());
}

app.get("/healthz", (_req, res) => {
    const status = stopping ? "stopping" : (isMaintenanceMode() ? "maintenance" : state);
    res.set("cache-control", "no-store").json({ status });
});

app.get("/readyz", (_req, res) => {
    const maintenance = isMaintenanceMode();
    const ready = state === "ready" && !stopping && !maintenance;
    res.status(ready ? 200 : 503).set("cache-control", "no-store").json({
        applicationReady: ready,
        status: maintenance ? "maintenance" : state
    });
});

app.use((req, res, next) => {
    if (req.path !== "/api" && !req.path.startsWith("/api/")) return next();
    if (isMaintenanceMode() && req.path !== "/api/healthz") {
        return res.status(503)
            .set("cache-control", "no-store")
            .set("retry-after", "120")
            .set("x-takyeh-status", "maintenance")
            .json({ error: MAINTENANCE_MESSAGE, code: "MAINTENANCE_MODE" });
    }
    if (runtime && !stopping) return runtime.handler(req, res);
    res.status(503)
        .set("cache-control", "no-store")
        .set("x-takyeh-status", state === "failed" ? "unavailable" : "starting")
        .json({
            error: state === "failed" ? MAINTENANCE_MESSAGE : "جاري تجهيز خدمة المنصة",
            code: state === "failed" ? "BACKEND_UNAVAILABLE" : "BACKEND_STARTING"
        });
});

app.use((req, res, next) => {
    let pathname;
    try {
        pathname = decodeURIComponent(req.path);
    } catch (_) {
        return res.sendStatus(400);
    }
    if (pathname.includes("\\") || pathname.split("/").some(part => part.startsWith("."))) {
        return res.sendStatus(404);
    }
    next();
});

app.use(express.static(publicDirectory, {
    dotfiles: "deny",
    index: false,
    redirect: false,
    setHeaders: (res) => {
        res.setHeader("Cache-Control", "no-cache");
    }
}));

app.get(/^(?!\/api)/, (req, res) => {
    if (path.extname(req.path) && req.path !== "/index.html") return res.sendStatus(404);
    if (isMaintenanceMode()) return sendMaintenancePage(res, "maintenance");
    if (state === "failed") return sendMaintenancePage(res, "unavailable");
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(path.join(publicDirectory, "index.html"));
});

app.use((_req, res) => {
    res.sendStatus(404);
});

app.use((_err, req, res, _next) => {
    if (res.headersSent) return;
    if (req.path === "/api" || req.path.startsWith("/api/")) {
        return res.status(500)
            .set("cache-control", "no-store")
            .set("x-takyeh-status", "unavailable")
            .json({ error: MAINTENANCE_MESSAGE, code: "INTERNAL_SERVER_ERROR" });
    }
    return sendMaintenancePage(res, "unavailable");
});

const server = http.createServer(app);

server.listen(process.env.PORT || 10000, "0.0.0.0", () => {
    console.log(`HTTP Server listening on 0.0.0.0:${process.env.PORT || 10000}`);
});

import(pathToFileURL(backendFile).href).then(async module => {
    backend = module;
    if (stopping) return module.closeCloudResources();
    runtime = await module.startCloud(server);
    if (stopping) return runtime.shutdown("startupCancelled");
    state = "ready";
    console.log("Application backend ready");
}).catch(async error => {
    state = "failed";
    console.error("Backend startup failed. Check build output, database and storage configuration.");
    if (backend) await backend.closeCloudResources().catch(() => undefined);
});

async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 25000);
    deadline.unref();
    try {
        if (runtime) await runtime.shutdown(signal);
        else {
            await new Promise(resolve => server.close(resolve));
            server.closeAllConnections();
            if (backend) await backend.closeCloudResources();
        }
        clearTimeout(deadline);
    } catch (_) {
        process.exitCode = 1;
    }
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
