import nodemailer from "nodemailer";

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

function getSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const from = process.env.SMTP_FROM?.trim() || user || "no-reply@syntime.local";

  if (!host || !user || !pass || Number.isNaN(port)) {
    return null;
  }

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
}

export async function sendPasswordResetOtpEmail(
  recipientEmail: string,
  otp: string
): Promise<void> {
  const smtp = getSmtpConfig();
  const isProduction = process.env.NODE_ENV === "production";

  if (!smtp) {
    if (isProduction) {
      throw new Error("SMTP_NOT_CONFIGURED");
    }

    console.info(
      `[DEV OTP] Password reset verification code for ${recipientEmail}: ${otp} (expires in 5 minutes)`
    );
    return;
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  await transporter.sendMail({
    from: smtp.from,
    to: recipientEmail,
    subject: "SynTime Password Reset Verification Code",
    text: `Your SynTime verification code is: ${otp}\n\nThis code is valid for 5 minutes and can only be used once. If you did not request a password reset, please ignore this email.`,
    html: `
      <div style="font-family: system-ui, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #17211d;">
        <h2 style="margin-bottom: 12px; color: #2F5F51;">SynTime Password Reset</h2>
        <p style="line-height: 1.5;">Use the verification code below to reset your SynTime password:</p>
        <div style="margin: 20px 0; padding: 16px; background: #E7F0EC; border-radius: 10px; text-align: center; font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #2F5F51;">
          ${otp}
        </div>
        <p style="font-size: 13px; color: #52605a;">This code expires in <strong>5 minutes</strong> and can only be used once.</p>
      </div>
    `,
  });
}
