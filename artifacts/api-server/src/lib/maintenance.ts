import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "./logger";

export const MAINTENANCE_MESSAGE =
  "نواجه حالياً مشكلة مؤقتة أو صيانة في النظام، وسنعود إليكم قريباً";

const TRUTHY_VALUES = new Set(["1", "true", "yes", "on"]);

export function isMaintenanceMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.MAINTENANCE_MODE?.trim().toLowerCase();
  return raw ? TRUTHY_VALUES.has(raw) : false;
}

const DB_UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "08000", // connection_exception
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08004", // sqlserver_rejected_establishment_of_sqlconnection
  "08006", // connection_failure
  "53300", // too_many_connections
  "53400", // configuration_limit_exceeded
]);

const DB_UNAVAILABLE_PATTERNS = [
  /connection terminated/i,
  /the database system is starting up/i,
  /the database system is shutting down/i,
  /too many clients/i,
  /remaining connection slots/i,
  /connect ECONNREFUSED/i,
  /connection refused/i,
  /timeout exceeded when trying to connect/i,
];

export function isDatabaseUnavailableError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as { code?: unknown; errno?: unknown; message?: unknown; cause?: unknown };
    if (typeof record.code === "string" && DB_UNAVAILABLE_CODES.has(record.code)) return true;
    if (typeof record.errno === "string" && DB_UNAVAILABLE_CODES.has(record.errno)) return true;
    if (typeof record.message === "string" && DB_UNAVAILABLE_PATTERNS.some(re => re.test(record.message as string))) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

export function renderMaintenanceHtml(logoPath = "/images/splash-logo.webp"): string {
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
          <img src="${logoPath}" alt="شعار منصة تكية" width="152" height="152" onerror="this.dataset.failed='true';this.style.visibility='hidden';" />
        </div>
        <h1>${MAINTENANCE_MESSAGE}</h1>
        <p>شكراً لصبركم وتفهمكم</p>
        <button type="button" onclick="window.location.reload()">إعادة المحاولة</button>
      </section>
    </main>
  </body>
</html>`;
}

export const maintenanceApiMiddleware: RequestHandler = (req, res, next) => {
  if (!isMaintenanceMode()) return next();
  if (req.path === "/healthz") return next();
  res
    .status(503)
    .setHeader("Cache-Control", "no-store")
    .setHeader("Retry-After", "120")
    .setHeader("X-Takyeh-Status", "maintenance")
    .json({ error: MAINTENANCE_MESSAGE, code: "MAINTENANCE_MODE" });
};

export const serverErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const dbUnavailable = isDatabaseUnavailableError(err);
  const status = dbUnavailable ? 503 : 500;
  const code = dbUnavailable ? "DATABASE_UNAVAILABLE" : "INTERNAL_SERVER_ERROR";
  logger.error({ err, status, code, path: req.path }, "Unhandled server error");

  res
    .status(status)
    .setHeader("Cache-Control", "no-store")
    .setHeader("X-Takyeh-Status", "unavailable");

  const wantsHtml = !req.path.startsWith("/api") && req.accepts("html") && !req.xhr;
  if (wantsHtml) {
    res.type("html").send(renderMaintenanceHtml());
    return;
  }
  res.json({ error: MAINTENANCE_MESSAGE, code });
};
