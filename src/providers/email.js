// Outgoing email. EMAIL_PROVIDER=console prints to the server log (development and tests);
// EMAIL_PROVIDER=resend sends through Resend (free tier: 3,000 emails a month).
import { config } from '../config.js';

/** Tests read what would have been sent. */
export const outbox = [];

const consoleProvider = {
  name: 'console',
  exposesCodes: true,
  async send({ to, subject, text }) {
    if (config.isTest) { outbox.push({ to, subject, text }); return; }
    console.log(`[email] to=${to} subject="${subject}"\n${text}\n`);
  },
};

const resendProvider = {
  name: 'resend',
  exposesCodes: false,
  async send({ to, subject, html, text }) {
    const { resendApiKey, from, replyTo } = config.email;
    if (!resendApiKey) throw new Error('RESEND_API_KEY is not set.');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${resendApiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (!res.ok) throw new Error(`Email send failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  },
};

export function emailProvider() {
  return { console: consoleProvider, resend: resendProvider }[config.email.provider] || consoleProvider;
}

export const sendEmail = (msg) => emailProvider().send(msg);

/** For notifications: never let a failed email break the request that triggered it. */
export function sendEmailQuietly(msg) {
  return sendEmail(msg).catch((err) => console.error(`[email] ${msg.subject} to ${msg.to} failed: ${err.message}`));
}
