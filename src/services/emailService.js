import nodemailer from 'nodemailer';

/**
 * Email Service (emailService.js)
 * LevelNLearn (SRMIST Campus Edition)
 * Handles sending transactional emails (such as Password Reset links).
 * Supports SMTP (via nodemailer), environment inspection, and local development/test outbox.
 */

// In-memory outbox for development and automated test inspection
const devOutbox = [];

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const hasSmtp = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

async function deliverEmail({ to, subject, textBody, htmlBody, devExtra = {} }) {
  const isDeployed = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;
  if (isDeployed && !hasSmtp() && !process.env.RESEND_API_KEY) {
    throw new Error(
      'Email delivery service is not configured. Set RESEND_API_KEY, or SMTP_HOST, SMTP_USER and SMTP_PASS, in the server environment.'
    );
  }
  if (process.env.RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || process.env.SMTP_FROM || 'LevelNLearn <onboarding@resend.dev>',
        to: [to],
        subject,
        text: textBody,
        html: htmlBody,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Resend API error ${res.status}: ${json.message || 'unknown error'}`);
    return { success: true, messageId: json.id, deliveryMode: 'resend', to };
  }
  if (hasSmtp()) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    const info = await transporter.sendMail({
      from: process.env.SMTP_FROM || `"LevelNLearn SRMIST" <${process.env.SMTP_USER}>`,
      to,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { success: true, messageId: info.messageId, deliveryMode: 'smtp', to };
  }
  // Local dev/test only: keep it in the dev outbox.
  const messageId = `msg_dev_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  devOutbox.push({ messageId, to, subject, textBody, htmlBody, timestamp: new Date().toISOString(), deliveryMode: 'dev-outbox', ...devExtra });
  return { success: true, messageId, deliveryMode: 'dev-outbox', to };
}

export const emailService = {
  /**
   * Inspects the current email configuration.
   * Reports whether an active SMTP/email provider is configured in environment variables.
   * @returns {{ configured: boolean, provider: string, host: string|null, details: string }}
   */
  isConfigured() {
    const host = process.env.SMTP_HOST || null;
    const user = process.env.SMTP_USER || null;
    const pass = process.env.SMTP_PASS || null;
    const resendKey = process.env.RESEND_API_KEY || null;

    if (resendKey) {
      return {
        configured: true,
        provider: 'Resend API',
        host: 'api.resend.com',
        details: 'Configured via RESEND_API_KEY',
      };
    }

    if (host && user && pass) {
      return {
        configured: true,
        provider: 'SMTP',
        host,
        details: `Configured via SMTP host ${host}:${process.env.SMTP_PORT || 587}`,
      };
    }

    const isDevOrTest = process.env.NODE_ENV !== 'production';

    return {
      configured: isDevOrTest, // in dev/test, simulated delivery or dev outbox operates
      provider: isDevOrTest ? 'Development Outbox (Simulated)' : 'None',
      host: null,
      details: isDevOrTest
        ? 'Operating in Development/Test mode with local in-memory outbox.'
        : 'No production SMTP or email service configured in .env (SMTP_HOST, SMTP_USER, SMTP_PASS required).',
    };
  },

  /**
   * Retrieves all sent emails in dev/test mode.
   * @returns {Array}
   */
  getDevOutbox() {
    return [...devOutbox];
  },

  /**
   * Clears the dev outbox (useful between test runs).
   */
  clearDevOutbox() {
    devOutbox.length = 0;
  },

  /**
   * Finds the latest sent email to a specific address in dev/test mode.
   * @param {string} email 
   * @returns {object|null}
   */
  getLatestEmailFor(email) {
    const cleanEmail = email.trim().toLowerCase();
    for (let i = devOutbox.length - 1; i >= 0; i--) {
      if (devOutbox[i].to.toLowerCase() === cleanEmail) {
        return devOutbox[i];
      }
    }
    return null;
  },

  /**
   * Sends the 6-digit code that confirms a new account's email address.
   * @param {{ to: string, code: string, userName?: string }} params
   */
  async sendSignupCodeEmail({ to, code, userName = 'SRMIST Scholar' }) {
    const safeName = escapeHtml(userName);
    const safeCode = escapeHtml(code);
    const subject = `${code} is your LevelNLearn confirmation code`;
    const textBody = `Hello ${userName},\n\n` +
      `Your LevelNLearn confirmation code is: ${code}\n\n` +
      `Enter it on the sign-up page to finish creating your campus account. It expires in 15 minutes.\n\n` +
      `If you did not try to create an account, you can ignore this email: no account is created without this code.\n\n` +
      `LevelNLearn`;
    const htmlBody = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #0B0F19; border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 16px; padding: 32px; color: #F8FAFC;">
        <h1 style="color: #FFFFFF; font-size: 24px; font-weight: 800; margin: 0 0 20px; text-align: center;">
          <span style="color: #A855F7;">Level</span>N<span style="color: #38BDF8;">Learn</span>
        </h1>
        <p style="color: #CBD5E1; font-size: 14px; line-height: 1.6;">Hello <strong>${safeName}</strong>, here is your code to finish creating your campus account:</p>
        <p style="text-align: center; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #E9D5FF; margin: 24px 0;">${safeCode}</p>
        <p style="color: #94A3B8; font-size: 12px; line-height: 1.5;">It expires in 15 minutes. If you did not try to create an account, ignore this email: no account is created without this code.</p>
      </div>
    `;
    const result = await deliverEmail({ to, subject, textBody, htmlBody, devExtra: { signupCode: code } });
    if (result.deliveryMode === 'dev-outbox') console.log(`[Email Service] Sign-up code for ${to}: ${code}`);
    return result;
  },

  /**
   * Sends a password reset email to a registered user.
   * @param {object} params
   * @param {string} params.to - Recipient email address
   * @param {string} params.resetUrl - Full password reset URL with secure token
   * @param {string} [params.userName] - Recipient full name or username
   * @param {boolean} [params.simulateFailure] - For test verification of delivery failure handling
   * @returns {Promise<{ success: boolean, messageId: string, deliveryMode: string }>}
   */
  async sendPasswordResetEmail({ to, resetUrl, userName = 'SRMIST Scholar', simulateFailure = false }) {
    if (simulateFailure) {
      throw new Error('SMTP connection timed out: unable to reach campus mail server.');
    }

    const isDeployed = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;

    // When deployed with no real email provider, fail honestly instead of
    // pretending the email was sent.
    if (isDeployed && !hasSmtp() && !process.env.RESEND_API_KEY) {
      throw new Error(
        'Email delivery service is not configured. Set RESEND_API_KEY, or SMTP_HOST, SMTP_USER and SMTP_PASS, in the server environment.'
      );
    }

    const safeName = escapeHtml(userName);
    const safeTo = escapeHtml(to);
    const safeUrl = escapeHtml(resetUrl);

    const subject = '🔐 Password Reset Instructions — LevelNLearn (SRMIST Campus Edition)';
    const textBody = `Hello ${userName},\n\n` +
      `We received a request to reset your LevelNLearn V2 campus account password.\n\n` +
      `Click the link below to set a new password:\n${resetUrl}\n\n` +
      `This link will expire in 60 minutes and can only be used once.\n\n` +
      `If you did not request this reset, you can safely ignore this email.\n\n` +
      `Best regards,\nSRMIST LevelNLearn Security Team`;

    const htmlBody = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #0B0F19; border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 16px; padding: 32px; color: #F8FAFC;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: #FFFFFF; font-size: 24px; font-weight: 800; margin: 0;">
            <span style="color: #A855F7;">Level</span>N<span style="color: #38BDF8;">Learn</span>
          </h1>
          <p style="color: #94A3B8; font-size: 13px; margin-top: 4px;">SRMIST Campus Gateway Edition</p>
        </div>

        <div style="background: rgba(30, 41, 59, 0.7); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; padding: 24px; margin-bottom: 24px;">
          <h2 style="color: #F8FAFC; font-size: 18px; margin-top: 0; margin-bottom: 12px;">Password Reset Request</h2>
          <p style="color: #CBD5E1; font-size: 14px; line-height: 1.6; margin-bottom: 20px;">
            Hello <strong>${safeName}</strong>, we received a request to reset the password associated with your SRMIST campus account (<code style="background: rgba(255, 255, 255, 0.1); padding: 2px 6px; border-radius: 4px; color: #E9D5FF;">${safeTo}</code>).
          </p>

          <div style="text-align: center; margin: 28px 0;">
            <a href="${safeUrl}" style="background: linear-gradient(135deg, #7C3AED, #A855F7); color: #FFFFFF; padding: 14px 28px; text-decoration: none; border-radius: 10px; font-weight: 700; font-size: 14px; display: inline-block; box-shadow: 0 4px 15px rgba(124, 58, 237, 0.4);">
              Reset My Password
            </a>
          </div>

          <p style="color: #94A3B8; font-size: 12px; line-height: 1.5; margin-bottom: 8px;">
            If the button doesn't work, copy and paste this link into your browser:
          </p>
          <p style="color: #A855F7; font-size: 12px; word-break: break-all; margin-top: 0;">
            <a href="${safeUrl}" style="color: #C084FC;">${safeUrl}</a>
          </p>
        </div>

        <div style="border-top: 1px solid rgba(255, 255, 255, 0.08); padding-top: 16px; font-size: 12px; color: #64748B; line-height: 1.5;">
          <p style="margin: 0 0 6px 0;">⏳ <strong>Security Note:</strong> This reset link expires in 60 minutes and is single-use.</p>
          <p style="margin: 0;">If you did not request a password reset, please ignore this email. Your current password will remain completely secure.</p>
        </div>
      </div>
    `;

    // 1. Resend HTTP API
    if (process.env.RESEND_API_KEY) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || process.env.SMTP_FROM || 'LevelNLearn <onboarding@resend.dev>',
          to: [to],
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(`Resend API error ${res.status}: ${json.message || 'unknown error'}`);
      }
      return { success: true, messageId: json.id, deliveryMode: 'resend', to };
    }

    // 2. SMTP (e.g. Gmail with an app password)
    if (hasSmtp()) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587', 10),
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      const info = await transporter.sendMail({
        from: process.env.SMTP_FROM || `"LevelNLearn SRMIST" <${process.env.SMTP_USER}>`,
        to,
        subject,
        text: textBody,
        html: htmlBody,
      });

      return {
        success: true,
        messageId: info.messageId,
        deliveryMode: 'smtp',
        to,
      };
    }

    // 3. Otherwise (local dev/test only), deliver to devOutbox and log
    const messageId = `msg_dev_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const emailRecord = {
      messageId,
      to,
      subject,
      textBody,
      htmlBody,
      resetUrl,
      timestamp: new Date().toISOString(),
      deliveryMode: 'dev-outbox',
    };

    devOutbox.push(emailRecord);
    console.log(`[Email Service] Delivered password reset instructions to ${to}`);
    console.log(`[Email Service] Reset URL: ${resetUrl}`);

    return {
      success: true,
      messageId,
      deliveryMode: 'dev-outbox',
      to,
      resetUrl,
    };
  },
};

export default emailService;
