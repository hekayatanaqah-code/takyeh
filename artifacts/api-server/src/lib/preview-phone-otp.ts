import { issuePhoneOtp } from "./phone-otp";

// Explicit opt-in, Replit workspace only. Never enable through request input.
export function isPreviewPhoneOtpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PREVIEW_PHONE_OTP === "true"
    && env.NODE_ENV === "development"
    && Boolean(env.REPL_ID)
    && Boolean(env.REPLIT_DEV_DOMAIN?.endsWith(".replit.dev"))
    && env.REPLIT_DEPLOYMENT !== "1"
    && !env.RENDER;
}

export async function issuePreviewPhoneOtp(
  phone: string,
  persist: Parameters<typeof issuePhoneOtp>[1],
  preview: boolean,
): Promise<string | undefined> {
  if (!preview) {
    await issuePhoneOtp(phone, persist);
    return undefined;
  }
  let previewCode: string | undefined;
  await issuePhoneOtp(phone, persist, async (_phone, code) => {
    previewCode = code;
    return { success: true };
  });
  return previewCode;
}
