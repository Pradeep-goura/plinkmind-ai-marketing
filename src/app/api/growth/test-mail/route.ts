import { ApiError, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getMailConfig } from "@/growth/config";
import { finalBody, sendEmail } from "@/growth/mail";

/** Sends a test email to the mailbox itself, to prove the settings work. */
export const POST = route(async () => {
  rateLimit("growth-test-mail", 5, 60000);
  const cfg = await getMailConfig();
  if (cfg.problem) throw new ApiError(400, cfg.problem, "NOT_CONFIGURED");
  try {
    await sendEmail({ to: cfg.fromEmail, subject: "Test from Plinkmind's growth team", body: await finalBody("This is a test. If you can read it, outreach emails will go out from this mailbox.") });
  } catch (err) {
    throw new ApiError(400, (err as Error).message, "MAIL_FAILED");
  }
  return { ok: true, to: cfg.fromEmail };
});
