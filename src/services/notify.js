// Emails that follow from booking and verification events. Always sent after the transaction commits,
// and never allowed to fail the request that caused them.
import { query } from '../db/pool.js';
import { sendEmailQuietly } from '../providers/email.js';
import { bookingConfirmedEmails, bookingCancelledEmail, lawyerDecisionEmail } from '../lib/emails.js';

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
  } catch (err) { console.error('[notify] decision', err.message); }
}
