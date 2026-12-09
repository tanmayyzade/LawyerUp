// Outgoing email. EMAIL_PROVIDER=console prints to the server log (development and tests);
// EMAIL_PROVIDER=brevo sends through Brevo's API (free: 300 emails a day, no domain needed: a verified
// single sender address such as a Gmail account works); EMAIL_PROVIDER=resend needs a domain you own.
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

/** "LawyerUp <hello@x.com>" → { name, email } */
function parseFrom(from) {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from || '');
  return m ? { name: m[1] || 'LawyerUp', email: m[2] } : { name: 'LawyerUp', email: from };
}

const brevoProvider = {
  name: 'brevo',
  exposesCodes: false,
  async send({ to, subject, html, text }) {
    const { brevoApiKey, from, replyTo } = config.email;
    if (!brevoApiKey) throw new Error('BREVO_API_KEY is not set.');
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: parseFrom(from), to: [{ email: to }], subject, htmlContent: html, textContent: text,
        ...(replyTo ? { replyTo: { email: replyTo } } : {}),
      }),
    });
    if (!res.ok) throw new Error(`Email send failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  },
};

export function emailProvider() {
  return { console: consoleProvider, brevo: brevoProvider, resend: resendProvider }[config.email.provider] || consoleProvider;
}

export const _parseFromForTests = parseFrom;

export const sendEmail = (msg) => emailProvider().send(msg);

/** For notifications: never let a failed email break the request that triggered it. */
export function sendEmailQuietly(msg) {
  return sendEmail(msg).catch((err) => console.error(`[email] ${msg.subject} to ${msg.to} failed: ${err.message}`));
}
