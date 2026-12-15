// The emails LawyerUp sends. Plain, readable HTML plus a text version.
import { config } from '../config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const site = () => config.publicUrl || 'http://localhost:4173';
const fmtIST = (d) => new Date(d).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
});
const rupees = (p) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function layout(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="margin:0 0 24px;font-weight:700;font-size:18px;letter-spacing:-0.02em">LawyerUp</p>
<div style="background:#fff;border-radius:16px;padding:28px">
<h1 style="margin:0 0 14px;font-size:20px;line-height:1.3">${esc(title)}</h1>
${bodyHtml}
</div>
<p style="margin:20px 4px 0;font-size:12px;color:#666;line-height:1.5">LawyerUp connects you with independent advocates. Nothing in this email is legal advice.<br><a href="${site()}" style="color:#666">${esc(site().replace(/^https?:\/\//, ''))}</a></p>
</div></body></html>`;
}
const p = (t) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${t}</p>`;
const btn = (href, label) => `<p style="margin:20px 0 4px"><a href="${href}" style="display:inline-block;background:#0B7A53;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:999px">${esc(label)}</a></p>`;

export function codeEmail(code, purpose) {
  const title = purpose === 'reset' ? 'Reset your LawyerUp password' : purpose === 'email_change' ? 'Confirm your new LawyerUp email' : 'Your LawyerUp verification code';
  const lead = purpose === 'reset'
    ? 'Use this code to set a new password:'
    : purpose === 'email_change'
      ? 'Use this code to confirm your new LawyerUp email address:'
      : 'Use this code to finish creating your account:';
  return {
    subject: `${code} is your LawyerUp ${purpose === 'reset' ? 'password reset' : purpose === 'email_change' ? 'email change' : 'verification'} code`,
    text: `${lead}\n\n${code}\n\nIt expires in ${config.otp.ttlMinutes} minutes. If you didn't ask for it, ignore this email.`,
    html: layout(title, p(esc(lead))
      + `<p style="margin:8px 0 18px;font-size:32px;font-weight:700;letter-spacing:0.2em">${esc(code)}</p>`
      + p(`It expires in ${config.otp.ttlMinutes} minutes. If you didn't ask for it, you can ignore this email.`)),
  };
}

export function bookingConfirmedEmails(b) {
  const when = fmtIST(b.starts_at);
  const link = `${site()}/#/bookings/${b.id}`;
  const mode = { video: 'Video call', phone: 'Phone call', in_person: 'In person' }[b.mode] || b.mode;
  const client = {
    to: b.client_email,
    subject: `Booked: ${b.lawyer_name}, ${when}`,
    text: `Your consultation with ${b.lawyer_name} is confirmed.\n\n${when} (IST), ${mode}\nPaid: ${rupees(b.total_paise)}\n\nDetails and calendar invite: ${link}`,
    html: layout('Your consultation is confirmed', p(`You're booked with <b>${esc(b.lawyer_name)}</b>.`)
      + p(`<b>${esc(when)}</b> (IST) · ${esc(mode)}<br>Paid ${esc(rupees(b.total_paise))}`)
      + p(`Free cancellation up to ${config.freeCancelHours ?? 4} hours before the start.`)
      + btn(link, 'View booking')),
  };
  const lawyer = {
    to: b.lawyer_email,
    subject: `New consultation: ${b.client_name}, ${when}`,
    text: `${b.client_name} booked a consultation with you.\n\n${when} (IST), ${mode}\n${b.issue_summary ? `Topic: ${b.issue_summary}\n` : ''}\nOpen it: ${site()}/#/practice/appointments`,
    html: layout('New consultation booked', p(`<b>${esc(b.client_name)}</b> booked a consultation with you.`)
      + p(`<b>${esc(when)}</b> (IST) · ${esc(mode)}`)
      + (b.issue_summary ? p(`Topic: ${esc(b.issue_summary)}`) : '')
      + btn(`${site()}/#/practice/appointments`, 'Open your schedule')),
  };
  return [client, lawyer];
}

export function bookingCancelledEmail(b, to, byWhom, refundPaise) {
  const when = fmtIST(b.starts_at);
  return {
    to,
    subject: `Cancelled: consultation on ${when}`,
    text: `The consultation on ${when} (IST) was cancelled by ${byWhom}.${refundPaise ? ` A refund of ${rupees(refundPaise)} is on its way.` : ''}`,
    html: layout('Consultation cancelled', p(`The consultation on <b>${esc(when)}</b> (IST) was cancelled by ${esc(byWhom)}.`)
      + (refundPaise ? p(`A refund of <b>${esc(rupees(refundPaise))}</b> is on its way to the original payment method.`) : '')),
  };
}

export function bookingReminderEmail(b, to, kind) {
  const when = fmtIST(b.starts_at);
  const mode = { video: 'Video call', phone: 'Phone call', in_person: 'In person' }[b.mode] || b.mode;
  const lead = kind === 'fifteen_minutes' ? 'starts in about 15 minutes' : 'is tomorrow';
  return {
    to,
    subject: `Reminder: your consultation ${lead}`,
    text: `Your consultation with ${b.lawyer_name} ${lead}.\n\n${when} (IST), ${mode}\nOpen your booking: ${site()}/#/bookings/${b.id}`,
    html: layout(`Your consultation ${lead}`, p(`Your consultation with <b>${esc(b.lawyer_name)}</b> ${lead}.`)
      + p(`<b>${esc(when)}</b> (IST) · ${esc(mode)}`)
      + btn(`${site()}/#/bookings/${b.id}`, 'Open booking')),
  };
}

export function lawyerDecisionEmail(to, name, approved, note) {
  return approved ? {
    to, subject: 'Your LawyerUp profile is live',
    text: `Hi ${name}, we checked your enrolment and your profile is now live. Clients can find and book you.\n\n${site()}/#/practice`,
    html: layout('Your profile is live', p(`Hi ${esc(name)}, we checked your enrolment and your profile is now visible to clients.`) + btn(`${site()}/#/practice`, 'Open your practice')),
  } : {
    to, subject: 'About your LawyerUp profile',
    text: `Hi ${name}, we couldn't verify your enrolment yet.${note ? ` Note: ${note}` : ''} Reply to this email if you think this is a mistake.`,
    html: layout('We couldn\'t verify your profile yet', p(`Hi ${esc(name)}, we couldn't verify your enrolment details.`) + (note ? p(`Note from our team: ${esc(note)}`) : '') + p('Reply to this email if you think this is a mistake.')),
  };
}

export function waitlistAvailableEmail(to, city, area, specialization) {
  const focus = specialization ? ` for ${specialization}` : '';
  return {
    to,
    subject: `A verified advocate is now available${focus}`,
    text: `A verified advocate is now available${focus} in ${city}${area ? ` near ${area}` : ''}. Browse the directory: ${site()}/#/find`,
    html: layout('A new advocate is available', p(`A verified advocate is now available${esc(focus)} in <b>${esc(city)}</b>${area ? ` near ${esc(area)}` : ''}.`) + btn(`${site()}/#/find`, 'Browse advocates')),
  };
}
