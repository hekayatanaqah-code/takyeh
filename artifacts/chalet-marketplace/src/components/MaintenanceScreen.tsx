import { useState } from "react";

const APPROVED_LOGO = `${import.meta.env.BASE_URL}images/splash-logo.webp`;

export const MAINTENANCE_MESSAGE =
  "نواجه حالياً مشكلة مؤقتة أو صيانة في النظام، وسنعود إليكم قريباً";

/**
 * Lightweight, database-independent maintenance & outage screen.
 * Safe to render during 500/503 outages, maintenance mode, or React error-boundary fallbacks.
 */
export default function MaintenanceScreen({
  message = MAINTENANCE_MESSAGE,
  onRetry,
  overlay = false,
}: {
  message?: string;
  onRetry?: () => void;
  overlay?: boolean;
}) {
  const [logoFailed, setLogoFailed] = useState(false);

  const handleRetry = () => {
    if (onRetry) {
      onRetry();
      return;
    }
    window.location.reload();
  };

  return (
    <div
      dir="rtl"
      lang="ar"
      role="alert"
      aria-live="polite"
      data-testid="maintenance-screen"
      className={
        overlay
          ? "fixed inset-0 z-[2147483002] flex items-center justify-center bg-[#faf8f5] p-6 text-center"
          : "min-h-dvh flex items-center justify-center bg-[#faf8f5] p-6 text-center"
      }
    >
      <section className="w-full max-w-[460px] rounded-[24px] border border-[#ede4d8] bg-white px-7 py-10 shadow-[0_12px_36px_rgba(84,32,79,0.06)] sm:px-8">
        <div className="relative mx-auto mb-6 grid h-[132px] w-[132px] place-items-center sm:h-[152px] sm:w-[152px]">
          {logoFailed ? (
            <span className="text-[44px] font-bold text-[#54204f]">تكية</span>
          ) : (
            <img
              src={APPROVED_LOGO}
              alt="شعار منصة تكية"
              width={152}
              height={152}
              className="h-full w-full object-contain"
              onError={() => setLogoFailed(true)}
            />
          )}
        </div>

        <h1 className="mb-3 text-[18px] font-bold leading-[1.75] text-[#462343] sm:text-[20px]">
          {message}
        </h1>

        <p className="mb-7 text-sm leading-[1.85] text-[#7c6a5c]">
          شكراً لصبركم وتفهمكم
        </p>

        <button
          type="button"
          onClick={handleRetry}
          data-testid="maintenance-retry-button"
          className="inline-flex min-w-[168px] cursor-pointer items-center justify-center rounded-xl bg-[#78543d] px-6 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-[#644532] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#54204f]/40 focus-visible:ring-offset-2"
        >
          إعادة المحاولة
        </button>
      </section>
    </div>
  );
}
