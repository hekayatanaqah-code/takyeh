import { useState, useRef, useCallback, useEffect } from "react";
import { useParams } from "wouter";
import { Loader2, CheckCircle, AlertCircle, Pen, Trash2, Printer, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDualDate } from "@/lib/hijri";
import { contractMoney, contractTermsText, contractSignerDefaults } from "@/lib/digitalContracts";
import { SAUDI_RIYAL_FONT_CSS } from "@/lib/saudiCurrencyFont";
import { formatCancellationPolicySummary } from "@/lib/cancellationPolicy";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

const toAr = (n: number | string) =>
  String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[+d]);

export interface ContractBooking {
  id: number;
  clientName: string;
  clientPhone?: string | null;
  chaletName: string;
  chaletLocation?: string | null;
  chaletDistrict?: string | null;
  chaletWhatsapp?: string | null;
  chaletLogoUrl?: string | null;
  contractTerms?: string | null;
  cancellationWindowEnabled?: boolean | null;
  cancellationWindowHours?: number | null;
  cancellationPolicyText?: string | null;
  bookingPolicyText?: string | null;
  bookingDate: string;
  durationDays: number;
  period: string | null;
  totalPrice: string | null;
  depositPaid: string | null;
  insuranceFee: string | null;
  insuranceReceived: boolean | null;
  contractSigned: boolean;
  contractSignerName: string | null;
  contractSignerId: string | null;
  contractSignatureDataUrl: string | null;
  contractSignedAt: string | null;
  prevSignerName: string | null;
  prevSignerId: string | null;
  morningCheckIn: string | null;
  morningCheckOut: string | null;
  eveningCheckIn: string | null;
  eveningCheckOut: string | null;
  fullDayCheckIn: string | null;
  fullDayCheckOut: string | null;
}

interface SignedData {
  signerName: string;
  signerId: string;
  signatureDataUrl: string;
}

function periodLabel(p: string | null) {
  if (!p) return "";
  if (p === "morning") return "صباحي";
  if (p === "evening") return "مسائي";
  if (p === "full_day" || p === "full") return "يوم كامل";
  return p;
}

function periodTimeSuffix(period: string | null, b: {
  morningCheckIn: string | null; morningCheckOut: string | null;
  eveningCheckIn: string | null; eveningCheckOut: string | null;
  fullDayCheckIn: string | null; fullDayCheckOut: string | null;
}): string {
  let ci: string | null = null;
  let co: string | null = null;
  if (period === "morning")   { ci = b.morningCheckIn;  co = b.morningCheckOut; }
  if (period === "evening")   { ci = b.eveningCheckIn;  co = b.eveningCheckOut; }
  if (period === "full_day")  { ci = b.fullDayCheckIn;  co = b.fullDayCheckOut; }
  if (!ci && !co) return "";
  if (ci && co) return ` (من ${ci} إلى ${co})`;
  if (ci)       return ` (من ${ci})`;
  return ` (حتى ${co})`;
}

function Row({ label, value, highlight }: { label: string; value: React.ReactNode; highlight?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-slate-700 shrink-0">{label}</span>
      <span className={`font-medium text-right ${highlight ? "text-amber-950 font-bold" : "text-slate-950"}`}>{value}</span>
    </div>
  );
}

async function printContract() {
  await document.fonts?.ready;
  window.print();
}

export function ContractLetterhead({
  booking,
  signedData,
  signedAtFormatted,
}: {
  booking: ContractBooking;
  signedData: SignedData;
  signedAtFormatted: string | null;
}) {
  const dualDate = formatDualDate(booking.bookingDate);
  const fmtM = contractMoney;

  /* ── Hardcoded hex colors — no CSS variables, fully html2canvas-safe ── */
  const C = {
    primary:    "#8b5e2b",
    primaryFg:  "#faf7f2",
    fg:         "#2a2018",
    muted:      "#75604a",
    border:     "#e3d9cf",
    lightBg:    "#fdf9f6",
    emerald:    "#047857",
    white:      "#ffffff",
  } as const;

  const cell: React.CSSProperties = { padding: "8px 12px 8px 0", color: C.muted, width: 148, verticalAlign: "top", whiteSpace: "nowrap" };
  const cellVal: React.CSSProperties = { padding: "8px 0", color: C.fg, fontWeight: 500 };
  const rowDiv: React.CSSProperties = { borderBottom: `1px solid ${C.border}` };
  const secHead: React.CSSProperties = { margin: "0 0 10px", fontSize: 9, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: "0.5px" };

  return (
    <div className="contract-print-area" style={{ fontFamily: "'Saudi Riyal Symbol', 'Noto Sans Arabic', sans-serif", background: C.white, borderRadius: 16, border: `1px solid ${C.border}`, overflow: "hidden", direction: "rtl", textAlign: "right" }}>
      <style>{SAUDI_RIYAL_FONT_CSS}</style>

      {/* ── Platform Header ── */}
      <div className="contract-header" style={{ background: C.primary, padding: "14px 24px", textAlign: "center" }}>
        <p style={{ margin: 0, fontSize: 22, fontWeight: 900, color: "#ffffff", letterSpacing: "-0.5px" }}>تكية</p>
        <p style={{ margin: "3px 0 0", fontSize: 14, color: "#ffffff" }}>عقد إيجار شاليه رقمي موقَّع</p>
      </div>

      {/* ── Chalet Identity ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px 20px", borderBottom: `1px solid ${C.border}`, background: C.lightBg }}>
        {booking.chaletLogoUrl ? (
          <img src={booking.chaletLogoUrl} alt="شعار الشاليه"
            style={{ width: 64, height: 64, borderRadius: 12, objectFit: "cover", border: `1px solid ${C.border}`, flexShrink: 0 }} />
        ) : (
          <div style={{ width: 64, height: 64, borderRadius: 12, background: "rgba(139,94,43,0.1)", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid rgba(139,94,43,0.2)", flexShrink: 0 }}>
            <FileText style={{ width: 28, height: 28, color: "rgba(139,94,43,0.45)" }} />
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 17, fontWeight: 700, color: C.fg }}>{booking.chaletName}</p>
          {(booking.chaletLocation || booking.chaletDistrict) && (
            <p style={{ margin: "3px 0 0", fontSize: 11, color: C.muted }}>
              📍 {booking.chaletLocation ?? ""}
              {booking.chaletDistrict ? ` — حي ${booking.chaletDistrict}` : ""}
            </p>
          )}
        </div>
        <div style={{ flexShrink: 0, textAlign: "left" }}>
          <p style={{ margin: 0, fontSize: 9, color: C.muted }}>رقم الحجز</p>
          <p style={{ margin: 0, fontSize: 18, fontWeight: 900, color: C.primary }}>#{toAr(booking.id)}</p>
        </div>
      </div>

      {/* ── Parties ── */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: `1px solid ${C.border}` }}>
        {/* Lessor */}
        <div style={{ padding: "18px 12px", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 4 }}>
          <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: C.primary, letterSpacing: "0.3px" }}>الطرف الأول — المؤجِّر</p>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: C.fg }}>{booking.chaletName}</p>
          {booking.chaletWhatsapp && (
            <p style={{ margin: 0, fontSize: 12, color: C.muted, direction: "ltr" }}>{booking.chaletWhatsapp}</p>
          )}
        </div>
        {/* Tenant */}
        <div style={{ padding: "18px 12px", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 4, borderRight: `1px solid ${C.border}` }}>
          <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: C.emerald, letterSpacing: "0.3px" }}>الطرف الثاني — المستأجِر</p>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: C.fg }}>{signedData.signerName || "—"}</p>
          {booking.clientPhone && (
            <p style={{ margin: 0, fontSize: 12, color: C.muted, direction: "ltr" }}>جوال: {booking.clientPhone}</p>
          )}
          {signedData.signerId && (
            <p style={{ margin: 0, fontSize: 12, color: C.muted, direction: "ltr" }}>هوية: {toAr(signedData.signerId)}</p>
          )}
        </div>
      </div>

      {/* ── Booking Details Table ── */}
      <div style={{ padding: 20, borderBottom: `1px solid ${C.border}` }}>
        <p style={secHead}>تفاصيل الحجز</p>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <tbody>
            <tr style={rowDiv}>
              <td style={cell}>تاريخ الوصول</td>
              <td style={{ ...cellVal, fontWeight: 600 }}>
                {dualDate.hijri.replace(/\s*هـ\s*$/, "")}
                <span style={{ color: C.muted, fontSize: 11, marginRight: 6 }}>({dualDate.gregorian})</span>
              </td>
            </tr>
            <tr style={rowDiv}>
              <td style={cell}>المدة والفترة</td>
              <td style={cellVal}>
                {toAr(booking.durationDays)} {booking.durationDays === 1 ? "يوم" : "أيام"}
                {booking.period && (
                  <span style={{ marginRight: 6, color: C.primary, fontWeight: 600 }}>
                    · {periodLabel(booking.period)}{periodTimeSuffix(booking.period, booking)}
                  </span>
                )}
              </td>
            </tr>
            {booking.totalPrice && Number(booking.totalPrice) > 0 && (
              <tr style={{ ...rowDiv, background: "rgba(139,94,43,0.05)" }}>
                <td style={{ ...cell, fontWeight: 700, color: C.fg }}>إجمالي الإيجار</td>
                <td style={{ ...cellVal, fontWeight: 700, color: C.primary }}>{fmtM(booking.totalPrice)}</td>
              </tr>
            )}
            {booking.depositPaid && Number(booking.depositPaid) > 0 && (
              <tr style={rowDiv}>
                <td style={cell}>العربون المدفوع</td>
                <td style={cellVal}>{fmtM(booking.depositPaid)}</td>
              </tr>
            )}
            {booking.insuranceFee && Number(booking.insuranceFee) > 0 && (
              <tr style={rowDiv}>
                <td style={cell}>مبلغ التأمين</td>
                <td style={cellVal}>
                  {fmtM(booking.insuranceFee)}
                  {booking.insuranceReceived === false && (
                    <span style={{ marginRight: 6, color: "#b45309", fontWeight: 600, fontSize: 11 }}>⚠️ غير مستلم</span>
                  )}
                </td>
              </tr>
            )}
            {booking.totalPrice && Number(booking.totalPrice) > 0 && Number(booking.depositPaid ?? 0) > 0 && (() => {
              const _rem = Math.max(0, Number(booking.totalPrice) - Number(booking.depositPaid ?? 0));
              return (
                <tr style={{ ...rowDiv, background: "rgba(139,94,43,0.08)" }}>
                  <td style={{ ...cell, fontWeight: 700, color: "#8b5e2b" }}>المبلغ المتبقي</td>
                  <td style={{ ...cellVal, fontWeight: 700, color: _rem > 0 ? "#92400e" : "#065f46" }}>{fmtM(_rem)}</td>
                </tr>
              );
            })()}
          </tbody>
        </table>
      </div>

      {/* ── Terms & Conditions + Cancellation Policy ── */}
      <div style={{ padding: 20, borderBottom: `1px solid ${C.border}` }}>
        <p style={secHead}>الشروط والأحكام</p>
        <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 11, color: C.fg, lineHeight: 1.8 }}>{contractTermsText(booking.contractTerms)}</p>
        {(() => {
          const policy = formatCancellationPolicySummary({
            cancellationWindowEnabled: booking.cancellationWindowEnabled,
            cancellationWindowHours: booking.cancellationWindowHours,
            bookingPolicyText: booking.cancellationPolicyText ?? booking.bookingPolicyText,
          });
          return (
            <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: policy.enabled ? "#ecfdf5" : "#fffbeb", border: `1px solid ${policy.enabled ? "#a7f3d0" : "#fde68a"}` }}>
              <p style={{ margin: "0 0 4px", fontSize: 11, fontWeight: 700, color: policy.enabled ? "#065f46" : "#92400e" }}>
                سياسة إلغاء الحجز ({policy.badge})
              </p>
              <p style={{ margin: 0, fontSize: 11, color: C.fg, lineHeight: 1.7 }}>{policy.text}</p>
            </div>
          );
        })()}
      </div>

      {/* ── Signature & ID ── */}
      <div style={{ padding: 20 }}>
        <p style={secHead}>التوقيع والإثبات</p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 500, color: C.muted }}>توقيع المستأجر</p>
            {signedData.signatureDataUrl ? (
              <div style={{ flex: 1, minHeight: 116, border: "1px solid #a7f3d0", borderRadius: 12, overflow: "hidden", background: C.lightBg, display: "flex", alignItems: "center" }}>
                <img src={signedData.signatureDataUrl} alt="توقيع"
                  style={{ width: "100%", objectFit: "contain", maxHeight: 112, display: "block" }} />
              </div>
            ) : (
              <div style={{ flex: 1, minHeight: 116, border: `1px solid ${C.border}`, borderRadius: 12, background: C.lightBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: C.muted }}>
                لا يوجد توقيع
              </div>
            )}
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 500, color: C.muted }}>بيانات المستأجر</p>
            <div style={{ flex: 1, minHeight: 116, borderRadius: 12, border: `1px solid ${C.border}`, background: C.lightBg, padding: 14, display: "flex", flexDirection: "column", justifyContent: "center" }}>
              <p style={{ margin: "0 0 2px", fontSize: 9, color: C.muted }}>الاسم الكامل</p>
              <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 600, color: C.fg }}>{signedData.signerName || "—"}</p>
              <p style={{ margin: "0 0 2px", fontSize: 9, color: C.muted }}>رقم الهوية / الإقامة</p>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: C.fg }}>{signedData.signerId ? toAr(signedData.signerId) : "—"}</p>
            </div>
          </div>
        </div>
        {signedAtFormatted && (
          <p style={{ margin: "16px 0 0", fontSize: 13, fontWeight: 600, color: "#2a2018", textAlign: "center", paddingTop: 12, borderTop: `1px solid ${C.border}` }}>
            ✓ تاريخ التوقيع: {signedAtFormatted} · رقم الحجز: #{toAr(booking.id)}
          </p>
        )}
      </div>
    </div>
  );
}

export default function ContractPage() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const [booking, setBooking] = useState<ContractBooking | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [fullName, setFullName] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [wasAutoFilled, setWasAutoFilled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  /* alreadySigned = contract was signed before this session (loaded from DB) */
  const [alreadySigned, setAlreadySigned] = useState(false);
  /* justSigned = contract was signed just now in this session */
  const [justSigned, setJustSigned] = useState(false);
  /* signed data for display — populated from API (already signed) or form (just signed) */
  const [signedData, setSignedData] = useState<SignedData | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawing = useRef(false);
  const [hasSig, setHasSig] = useState(false);
  const [sigError, setSigError] = useState(false);

  useEffect(() => {
    if (!bookingId) return;
    fetch(`${BASE}/api/owner/contract/${bookingId}`, { credentials: "include" })
      .then(r => r.json())
      .then((data: ContractBooking & { error?: string }) => {
        if (data.error) { setLoadError(data.error); }
        else {
          setBooking(data);
          if (!data.contractSigned) {
            const defaults = contractSignerDefaults(data);
            setFullName(defaults.fullName);
            setIdNumber(defaults.idNumber);
            setWasAutoFilled(Boolean(defaults.fullName || defaults.idNumber));
          }
          if (data.contractSigned) {
            setAlreadySigned(true);
            setSignedData({
              signerName: data.contractSignerName ?? "",
              signerId: data.contractSignerId ?? "",
              signatureDataUrl: data.contractSignatureDataUrl ?? "",
            });
          }
        }
        setLoading(false);
      })
      .catch(() => { setLoadError("تعذّر تحميل بيانات العقد."); setLoading(false); });
  }, [bookingId]);

  useEffect(() => {
    document.title = "منصة تكية - لحجز الوجهات والخدمات";
    return () => { document.title = "منصة تكية - لحجز الوجهات والخدمات"; };
  }, [booking]);

  const getPos = (e: React.MouseEvent | React.TouchEvent, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ("touches" in e) {
      const t = e.touches[0];
      return { x: (t.clientX - rect.left) * scaleX, y: (t.clientY - rect.top) * scaleY };
    }
    return { x: ((e as React.MouseEvent).clientX - rect.left) * scaleX, y: ((e as React.MouseEvent).clientY - rect.top) * scaleY };
  };

  const startDraw = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    isDrawing.current = true;
    const pos = getPos(e, canvas);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    setSigError(false);
  }, []);

  const draw = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    if (!isDrawing.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pos = getPos(e, canvas);
    ctx.lineTo(pos.x, pos.y);
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    setHasSig(true);
  }, []);

  const endDraw = useCallback(() => { isDrawing.current = false; }, []);

  const clearSig = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSig(false);
  };

  const idDigits = idNumber.replace(/\D/g, "");
  const idValid  = idDigits.length === 10;

  const handleSubmit = async () => {
    if (!fullName.trim()) return;
    if (!idValid) return;
    if (!hasSig) { setSigError(true); return; }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sigDataUrl = canvas.toDataURL("image/png");
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`${BASE}/api/owner/contract/${bookingId}/sign`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: fullName.trim(), idNumber: idDigits, signatureDataUrl: sigDataUrl }),
      });
      const data = await res.json();
      if (!res.ok) { setSubmitError(data.error ?? "حدث خطأ أثناء الحفظ."); }
      else {
        setSignedData({ signerName: fullName.trim(), signerId: idNumber.trim(), signatureDataUrl: sigDataUrl });
        setJustSigned(true);
      }
    } catch { setSubmitError("تعذّر الاتصال. تأكّد من الاتصال بالإنترنت وأعد المحاولة."); }
    finally { setSubmitting(false); }
  };

  /* ── Loading ── */
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50" dir="rtl">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  /* ── Error ── */
  if (loadError || !booking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6" dir="rtl">
        <div className="text-center space-y-3">
          <AlertCircle className="w-12 h-12 mx-auto text-red-400" />
          <p className="font-semibold text-lg text-foreground">{loadError ?? "العقد غير موجود"}</p>
          <p className="text-sm text-muted-foreground">تحقّق من الرابط أو تواصل مع مالك العقار.</p>
        </div>
      </div>
    );
  }

  const dualDate = formatDualDate(booking.bookingDate);
  const fmtMoney = contractMoney;
  const signedAtFormatted = (() => {
    if (!booking.contractSignedAt) return null;
    try {
      const d = formatDualDate(new Date(booking.contractSignedAt).toISOString().slice(0, 10));
      return `${d.hijri.replace(/\s*هـ\s*$/, "")} (${d.gregorian})`;
    } catch { return null; }
  })();

  /* ── Already Signed (re-opened by anyone) ── */
  if (alreadySigned && signedData) {
    return (
      <div className="min-h-screen bg-slate-50 pb-10" dir="rtl">
        <div className="max-w-lg mx-auto px-4 py-6 space-y-5">
          {/* Status Banner */}
          <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 flex items-center gap-3 contract-no-print">
            <CheckCircle className="w-7 h-7 text-emerald-600 shrink-0" />
            <div>
              <p className="font-bold text-emerald-800 text-base">هذا العقد تم توقيعه واعتماده بنجاح ✓</p>
              {signedAtFormatted && (
                <p className="text-xs text-emerald-700 mt-0.5">تاريخ التوقيع: {signedAtFormatted}</p>
              )}
            </div>
          </div>

          {/* Premium Letterhead */}
          <ContractLetterhead
            booking={booking}
            signedData={signedData}
            signedAtFormatted={signedAtFormatted}
          />

          {/* Print / Save as PDF */}
          <Button
            variant="outline"
            className="w-full h-11 font-semibold border-emerald-300 text-emerald-700 hover:bg-emerald-50 contract-no-print"
            onClick={printContract}
          >
            <Printer className="w-4 h-4 me-2" />
            🖨️ طباعة / حفظ بصيغة PDF
          </Button>
        </div>
      </div>
    );
  }

  /* ── Just Signed (fresh success) ── */
  if (justSigned && signedData) {
    return (
      <div className="min-h-screen bg-green-50 pb-10" dir="rtl">
        <div className="max-w-lg mx-auto px-4 py-6 space-y-5">
          {/* Success Header */}
          <div className="text-center space-y-3 contract-no-print">
            <div className="w-20 h-20 mx-auto rounded-full bg-green-100 flex items-center justify-center">
              <CheckCircle className="w-10 h-10 text-green-600" />
            </div>
            <h2 className="text-xl font-bold text-green-800">تم اعتماد العقد ✓</h2>
            <p className="text-green-700 text-sm">تمّ توقيع عقد الإيجار بنجاح. يمكنك طباعته أو حفظه بصيغة PDF.</p>
          </div>

          {/* Premium Letterhead */}
          <ContractLetterhead
            booking={booking}
            signedData={signedData}
            signedAtFormatted={signedAtFormatted}
          />

          {/* Print CTA */}
          <Button
            className="w-full h-12 text-base font-bold rounded-xl bg-green-600 hover:bg-green-700 text-white contract-no-print"
            onClick={printContract}
          >
            <Printer className="w-5 h-5 me-2" />
            🖨️ طباعة / حفظ بصيغة PDF
          </Button>
          <p className="text-center text-xs text-muted-foreground pb-4 contract-no-print">
            اختر "حفظ بصيغة PDF" في نافذة الطباعة للاحتفاظ بنسخة وإرسالها عبر واتساب.
          </p>
        </div>
      </div>
    );
  }

  /* ── Unsigned Form ── */
  return (
    <div className="min-h-screen bg-slate-50" dir="rtl">
      <div className="max-w-lg mx-auto px-4 py-6 space-y-5">

        {/* Header */}
        <div className="text-center space-y-1">
          <div className="text-3xl font-extrabold text-primary tracking-tight">تكية</div>
          <p className="text-sm text-muted-foreground">عقد إيجار شاليه — يرجى القراءة والتوقيع</p>
        </div>

        {/* Booking Summary Card */}
        <div className="bg-white rounded-2xl border border-border shadow-sm p-5 space-y-3">
          <h2 className="font-bold text-base text-foreground border-b border-border pb-2">تفاصيل الحجز</h2>
          <div className="space-y-2 text-sm">
            <Row label="العقار" value={booking.chaletName} />
            <Row label="رقم الحجز" value={`#${toAr(booking.id)}`} />
            <Row
              label="تاريخ الوصول"
              value={
                <span>
                  {dualDate.hijri.replace(/\s*هـ\s*$/, "")}
                  <span className="text-muted-foreground ms-1 text-xs">({dualDate.gregorian})</span>
                </span>
              }
            />
            <Row
              label="المدة"
              value={`${toAr(booking.durationDays)} ${booking.durationDays === 1 ? "يوم" : "أيام"}${booking.period ? ` · ${periodLabel(booking.period)}${periodTimeSuffix(booking.period, booking)}` : ""}`}
            />
            {booking.totalPrice && (
              <Row label="إجمالي قيمة الإيجار" value={fmtMoney(booking.totalPrice)} highlight />
            )}
            {booking.depositPaid && Number(booking.depositPaid) > 0 && (
              <Row label="العربون المدفوع" value={fmtMoney(booking.depositPaid)} />
            )}
            {booking.insuranceFee && Number(booking.insuranceFee) > 0 && (
              <Row
                label="مبلغ التأمين"
                value={
                  <span>
                    {fmtMoney(booking.insuranceFee)}
                    {booking.insuranceReceived === false && (
                      <span className="ms-2 text-amber-700 font-semibold text-xs">⚠️ غير مستلم</span>
                    )}
                  </span>
                }
              />
            )}
            {booking.totalPrice && Number(booking.totalPrice) > 0 && Number(booking.depositPaid ?? 0) > 0 && (() => {
              const _rem = Math.max(0, Number(booking.totalPrice) - Number(booking.depositPaid ?? 0));
              return (
                <Row
                  label="المبلغ المتبقي"
                  value={fmtMoney(_rem)}
                  highlight={_rem > 0}
                />
              );
            })()}
          </div>
        </div>

        {/* Policies */}
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3">
          <div className="space-y-1.5">
            <h3 className="font-bold text-sm text-amber-800">📋 الشروط والأحكام</h3>
            <p className="whitespace-pre-wrap text-sm font-medium text-amber-950 leading-7">{contractTermsText(booking.contractTerms)}</p>
          </div>
          {(() => {
            const policy = formatCancellationPolicySummary({
              cancellationWindowEnabled: booking.cancellationWindowEnabled,
              cancellationWindowHours: booking.cancellationWindowHours,
              bookingPolicyText: booking.cancellationPolicyText ?? booking.bookingPolicyText,
            });
            return (
              <div className={`rounded-xl border p-3 space-y-1 ${
                policy.enabled
                  ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                  : "bg-white/80 border-amber-300 text-amber-950"
              }`}>
                <p className="font-bold text-xs">
                  سياسة إلغاء الحجز — {policy.badge}
                </p>
                <p className="text-sm font-medium leading-6">{policy.text}</p>
              </div>
            );
          })()}
        </div>

        {/* Signer Info */}
        <div className="bg-white rounded-2xl border border-border shadow-sm p-5 space-y-4">
          <h2 className="font-bold text-base text-foreground">بيانات المستأجر</h2>
          <div className="space-y-3">
            {wasAutoFilled && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
                تنويه: يمكنك تعديل الاسم ورقم الهوية في حال رغبتك بتسجيل العقد باسم شخص آخر.
              </p>
            )}
            <div className="space-y-1.5">
              <label className="text-sm font-medium">الاسم الكامل *</label>
              <Input
                placeholder="أدخل اسمك الكامل"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                className="text-right px-3"
                data-no-arabic
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">رقم الهوية / الإقامة *</label>
              <Input
                placeholder="١٠ أرقام"
                value={toAr(idNumber)}
                onChange={e => setIdNumber(
                  e.target.value
                    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
                    .replace(/\D/g, "")
                    .slice(0, 10)
                )}
                className={`text-right px-3 ${idNumber.length > 0 && !idValid ? "border-red-400 focus-visible:ring-red-300" : ""}`}
                inputMode="numeric"
                maxLength={10}
              />
              {idNumber.length > 0 && !idValid && (
                <p className="text-xs text-red-500 flex items-center gap-1">
                  <span>⚠️</span> رقم الهوية يجب أن يتكوّن من ١٠ أرقام بالضبط ({toAr(idNumber.length)}/١٠)
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Signature Pad */}
        <div className="bg-white rounded-2xl border border-border shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base text-foreground flex items-center gap-2">
              <Pen className="w-4 h-4 text-primary" />
              التوقيع بالإصبع
            </h2>
            <button
              type="button"
              onClick={clearSig}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              مسح التوقيع
            </button>
          </div>
          <div
            className={`rounded-xl border-2 overflow-hidden ${sigError ? "border-red-400" : hasSig ? "border-green-400" : "border-dashed border-slate-300"}`}
            style={{ touchAction: "none" }}
          >
            <canvas
              ref={canvasRef}
              width={600}
              height={200}
              className="w-full bg-slate-50 cursor-crosshair"
              style={{ display: "block" }}
              onMouseDown={startDraw}
              onMouseMove={draw}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={startDraw}
              onTouchMove={draw}
              onTouchEnd={endDraw}
            />
          </div>
          {sigError && <p className="text-xs text-red-500">يرجى رسم توقيعك أولاً.</p>}
          {!hasSig && !sigError && (
            <p className="text-xs text-muted-foreground text-center">وقّع بإصبعك داخل المستطيل أعلاه</p>
          )}
        </div>

        {submitError && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2 text-sm text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {submitError}
          </div>
        )}

        <Button
          className="w-full h-12 text-base font-bold rounded-xl bg-primary hover:bg-primary/90"
          onClick={handleSubmit}
          disabled={submitting || !fullName.trim() || !idValid}
        >
          {submitting ? <Loader2 className="w-5 h-5 animate-spin me-2" /> : null}
          اعتماد وتوقيع العقد
        </Button>

        <p className="text-center text-xs text-muted-foreground pb-4">
          بالضغط على الزر أعلاه، تقرّ بأنك قرأت الشروط والأحكام ووافقت عليها.
        </p>
      </div>
    </div>
  );
}
