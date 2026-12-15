// Emails that follow from booking and verification events. Always sent after the transaction commits,
// and never allowed to fail the request that caused them.
import { query } from '../db/pool.js';
import { sendEmailQuietly } from '../providers/email.js';
import { sendReminderQuietly } from '../providers/reminders.js';
import { bookingConfirmedEmails, bookingCancelledEmail, bookingReminderEmail, lawyerDecisionEmail, waitlistAvailableEmail } from '../lib/emails.js';

async function loadBooking(id) {
  const { rows: [b] } = await query(
    `SELECT b.*, c.name AS client_name, c.email AS client_email, l.name AS lawyer_name, l.email AS lawyer_email
       FROM bookings b JOIN users c ON c.id = b.client_id JOIN users l ON l.id = b.lawyer_id WHERE b.id = $1`, [id]);
  return b;
}

export async function notifyBookingConfirmed(bookingId) {
  try {
    const b = await loadBooking(bookingId);
    if (b) await Promise.all(bookingConfirmedEmails(b).filter((m) => m.to).map(sendEmailQuietly));
  } catch (err) { console.error('[notify] confirmed', err.message); }
}

export async function notifyBookingCancelled(bookingId, byRole, refundPaise) {
  try {
    const b = await loadBooking(bookingId);
    if (!b) return;
    const by = { client: 'the client', lawyer: 'the lawyer', admin: 'LawyerUp' }[byRole] || 'LawyerUp';
    const to = [];
    if (byRole !== 'client') to.push([b.client_email, refundPaise]);
    if (byRole !== 'lawyer') to.push([b.lawyer_email, 0]);
    await Promise.all(to.filter(([e]) => e).map(([e, r]) => sendEmailQuietly(bookingCancelledEmail(b, e, by, r))));
  } catch (err) { console.error('[notify] cancelled', err.message); }
}

export async function notifyLawyerDecision(lawyerId, approved, note) {
  try {
    const { rows: [u] } = await query('SELECT name, email FROM users WHERE id = $1', [lawyerId]);
    if (u?.email) await sendEmailQuietly(lawyerDecisionEmail(u.email, u.name, approved, note));
    if (approved) await notifyWaitlist(lawyerId);
  } catch (err) { console.error('[notify] decision', err.message); }
}

async function notifyWaitlist(lawyerId) {
  const { rows: [lawyer] } = await query(
    `SELECT c.slug AS city, c.name AS city_name, lp.area,
            COALESCE(array_agg(s.slug) FILTER (WHERE s.slug IS NOT NULL), '{}') AS issues
       FROM lawyer_profiles lp JOIN cities c ON c.id=lp.city_id
       LEFT JOIN lawyer_specializations ls ON ls.lawyer_id=lp.user_id
       LEFT JOIN specializations s ON s.id=ls.specialization_id
      WHERE lp.user_id=$1 GROUP BY c.slug, c.name, lp.area`, [lawyerId]);
  if (!lawyer) return;
  const { rows } = await query(
    `SELECT id, email, area, specialization FROM waitlist_entries
      WHERE notified_at IS NULL AND city=$1
        AND (area IS NULL OR area='' OR lower($2) LIKE '%' || lower(area) || '%' OR lower(area) LIKE '%' || lower($2) || '%')
        AND (specialization IS NULL OR specialization='' OR specialization = ANY($3::text[]))
      ORDER BY created_at LIMIT 500`, [lawyer.city, lawyer.area || '', lawyer.issues]);
  for (const entry of rows) {
    await sendEmailQuietly(waitlistAvailableEmail(entry.email, lawyer.city_name, entry.area, entry.specialization));
    await query('UPDATE waitlist_entries SET notified_at=now() WHERE id=$1 AND notified_at IS NULL', [entry.id]);
  }
}

/** Idempotent email reminders. Phone/WhatsApp delivery can be enabled later
 * through the same hook without changing booking state or user flows. */
export async function sendBookingReminders() {
  const windows = [
    { kind: 'day_before', low: 23.5, high: 24.5 },
    { kind: 'fifteen_minutes', low: 0.23, high: 0.30 },
  ];
  for (const w of windows) {
    const { rows } = await query(
      `SELECT b.id, b.starts_at, b.mode, l.name AS lawyer_name, c.email AS client_email, l.email AS lawyer_email,
              c.phone AS client_phone, l.phone AS lawyer_phone
         FROM bookings b JOIN users c ON c.id=b.client_id JOIN users l ON l.id=b.lawyer_id
        WHERE b.status='confirmed' AND b.starts_at > now() + ($1 * interval '1 hour')
          AND b.starts_at <= now() + ($2 * interval '1 hour')`, [w.low, w.high]);
    for (const b of rows) {
      const { rowCount } = await query(
        `INSERT INTO booking_reminders (booking_id, kind) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [b.id, w.kind]);
      if (rowCount) {
        await Promise.all([b.client_email, b.lawyer_email].filter(Boolean).map((to) => sendEmailQuietly(bookingReminderEmail({ ...b, lawyer_name: b.lawyer_name }, to, w.kind))));
        const whenText = new Date(b.starts_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
        await Promise.all([b.client_phone, b.lawyer_phone].filter(Boolean).map((phone) => sendReminderQuietly(phone, whenText)));
      }
    }
  }
}
