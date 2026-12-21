import { Router } from 'express';
import { config, checkoutAvailable } from '../config.js';
import { query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { ah, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import * as v from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import {
  BOOKING_COLUMNS, BOOKING_FROM, createBooking, getBookingFor, cancelBooking, completeBooking, retryPayment, rescheduleBooking,
} from '../services/bookings.js';
import { expireStaleHolds } from '../services/availability.js';
import { bookingIcs } from '../lib/ics.js';

const r = Router();
r.use(requireAuth);

const loadId = (req) => {
  if (!v.isUuid(req.params.id)) throw notFound('Booking not found.');
  return req.params.id;
};

// List my bookings (client: as client; lawyer: as lawyer). ?scope=upcoming|past
r.get('/', ah(async (req, res) => {
  await expireStaleHolds({ query });
  const scope = v.oneOf(req.query.scope || 'all', 'scope', ['all', 'upcoming', 'past']);
  const col = req.user.role === 'lawyer' ? 'b.lawyer_id' : 'b.client_id';
  const scopeSql = {
    all: '',
    upcoming: `AND b.ends_at >= now() AND b.status IN ('pending_payment','confirmed')`,
    past: `AND (b.ends_at < now() OR b.status IN ('cancelled','completed','expired'))`,
  }[scope];
  const { rows } = await query(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE ${col} = $1 ${scopeSql}
      ORDER BY b.starts_at ${scope === 'past' ? 'DESC' : 'ASC'} LIMIT 200`, [req.user.id]);
  rows.forEach((b) => { if (b.status !== 'confirmed') b.meeting_url = null; });
  res.json({ bookings: rows });
}));

// Create a booking (holds the slot) and open a payment order.
r.post('/', requireRole('client'), ah(async (req, res) => {
  const b = req.body || {};
  if (!checkoutAvailable()) throw new HttpError(503, 'Online payments are unavailable. No appointment was held.', 'checkout_unavailable');
  if (!req.user.phone) {
    throw new HttpError(403, 'Add your mobile number so your lawyer can reach you.', 'phone_required');
  }
  if (config.kyc.requiredForBooking && req.user.kyc_status !== 'verified') {
    throw new HttpError(403, 'Please verify your identity before booking a consultation.', 'kyc_required');
  }
  if (!v.isUuid(b.lawyerId)) throw badRequest('Choose a lawyer.');
  const startsAt = new Date(b.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw badRequest('Choose a time slot.');
  const mode = v.oneOf(b.mode, 'Consultation mode', ['video', 'phone', 'in_person']);
  const issueSummary = v.rejectSensitive(v.str(b.issueSummary, 'Topic', { max: 500, optional: true }), 'Topic');
  const { booking, checkout } = await createBooking(req.user, { lawyerId: b.lawyerId, startsAt, mode, issueSummary });
  res.status(201).json({ booking: await getBookingFor(req.user, booking.id), checkout });
}));

r.get('/:id', ah(async (req, res) => {
  res.json({ booking: await getBookingFor(req.user, loadId(req)) });
}));

// Small, participant-only attachments for the pre-consultation brief. Files are
// capped at 4 MB and limited to PDF/JPEG/PNG; identity documents are not a
// supported upload type and staff cannot access consultation documents.
r.post('/:id/documents', ah(async (req, res) => {
  if (req.user.role === 'admin') throw forbidden('Staff cannot read consultation documents.');
  const b = await getBookingFor(req.user, loadId(req));
  if (!['pending_payment', 'confirmed', 'completed'].includes(b.status)) throw conflict('Documents cannot be added to this booking.', 'documents_closed');
  const filename = v.str(req.body?.filename, 'Filename', { max: 180 });
  const mimeType = v.oneOf(req.body?.mimeType, 'File type', ['application/pdf', 'image/jpeg', 'image/png']);
  const encoded = v.str(req.body?.data, 'File data', { max: 5_700_000 });
  const data = Buffer.from(encoded.replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!data.length || data.length > 4 * 1024 * 1024) throw badRequest('Each file must be smaller than 4 MB.');
  const { rows: [doc] } = await query(
    `INSERT INTO booking_documents (booking_id, uploaded_by, filename, mime_type, size_bytes, data)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, filename, mime_type, size_bytes, created_at`,
    [b.id, req.user.id, filename.replace(/[\\/\0]/g, '-'), mimeType, data.length, data]);
  res.status(201).json({ document: doc });
}));

r.get('/:id/documents/:documentId', ah(async (req, res) => {
  if (req.user.role === 'admin') throw forbidden('Staff cannot read consultation documents.');
  const b = await getBookingFor(req.user, loadId(req));
  if (!v.isUuid(req.params.documentId)) throw notFound('Document not found.');
  const { rows: [doc] } = await query(
    'SELECT filename, mime_type, data FROM booking_documents WHERE id = $1 AND booking_id = $2',
    [req.params.documentId, b.id]);
  if (!doc) throw notFound('Document not found.');
  res.set({ 'Content-Type': doc.mime_type, 'Content-Disposition': `inline; filename="${doc.filename.replace(/"/g, '')}"`, 'Cache-Control': 'private, no-store' });
  res.send(doc.data);
}));

// Fresh / reused payment order for a booking still on hold.
r.post('/:id/payment-order', requireRole('client'), ah(async (req, res) => {
  res.json({ checkout: await retryPayment(req.user, loadId(req)) });
}));

r.post('/:id/cancel', ah(async (req, res) => {
  const reason = v.str(req.body?.reason, 'Reason', { max: 300, optional: true });
  res.json(await cancelBooking(req.user, loadId(req), reason));
}));

r.post('/:id/reschedule', ah(async (req, res) => {
  const id = loadId(req);
  if (req.user.role === 'admin') throw forbidden('Admins cannot reschedule consultations.');
  const startsAt = new Date(req.body?.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw badRequest('Choose a new time.');
  res.json(await rescheduleBooking(req.user, id, startsAt));
}));

// Calendar file with 24 h and 15 min reminders. Re-download after a reschedule to update the event.
r.get('/:id/calendar.ics', ah(async (req, res) => {
  const b = await getBookingFor(req.user, loadId(req));
  if (b.status !== 'confirmed') throw conflict('Calendar invites are available for confirmed consultations.', 'not_confirmed');
  const viewer = b.lawyer_id === req.user.id ? 'lawyer' : 'client';
  const site = `${req.protocol}://${req.get('host')}`;
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="lawyerup-${b.id.slice(0, 8)}.ics"`, 'Cache-Control': 'no-store' });
  res.send(bookingIcs(b, viewer, site));
}));

r.post('/:id/complete', requireRole('lawyer', 'admin'), ah(async (req, res) => {
  res.json({ booking: await completeBooking(req.user, loadId(req)) });
}));

// ---------------------------------------------------------------- messages (participants of a confirmed/completed booking)
async function chatBooking(user, id) {
  const b = await getBookingFor(user, id);
  if (user.role === 'admin') throw forbidden('Admins cannot read consultation messages.');
  if (!['confirmed', 'completed'].includes(b.status)) {
    throw conflict('Messaging opens once the booking is paid and confirmed.', 'chat_closed');
  }
  return b;
}

r.get('/:id/messages', ah(async (req, res) => {
  const b = await chatBooking(req.user, loadId(req));
  const after = v.int(req.query.after ?? 0, 'after', { min: 0 });
  const { rows } = await query(
    `SELECT m.id, m.sender_id, u.name AS sender_name, m.body, m.created_at
       FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE m.booking_id = $1 AND m.id > $2 ORDER BY m.id LIMIT 500`, [b.id, after]);
  if (rows.length) {
    await query(`INSERT INTO message_reads (booking_id, user_id, last_read_id) VALUES ($1,$2,$3)
                 ON CONFLICT (booking_id, user_id) DO UPDATE SET last_read_id = GREATEST(message_reads.last_read_id, EXCLUDED.last_read_id), updated_at = now()`,
      [b.id, req.user.id, rows[rows.length - 1].id]);
  }
  res.json({ messages: rows });
}));

r.post('/:id/messages', ah(async (req, res) => {
  const b = await chatBooking(req.user, loadId(req));
  const body = v.rejectSensitive(v.str(req.body?.body, 'Message', { max: 2000 }), 'Message');
  const { rows: [m] } = await query(
    `INSERT INTO messages (booking_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id, sender_id, body, created_at`,
    [b.id, req.user.id, body]);
  res.status(201).json({ message: { ...m, sender_name: req.user.name } });
}));

// ---------------------------------------------------------------- lawyer's private notes
r.put('/:id/notes', requireRole('lawyer'), ah(async (req, res) => {
  const id = loadId(req);
  const notes = v.str(req.body?.notes ?? '', 'Notes', { min: 0, max: 5000, optional: true });
  const { rowCount } = await query('UPDATE bookings SET lawyer_notes = $3, updated_at = now() WHERE id = $1 AND lawyer_id = $2', [id, req.user.id, notes]);
  if (!rowCount) throw notFound('Booking not found.');
  res.json({ ok: true });
}));

r.put('/:id/summary', requireRole('lawyer'), ah(async (req, res) => {
  const id = loadId(req);
  const summary = v.rejectSensitive(v.str(req.body?.summary ?? '', 'Summary', { max: 5000, optional: true }), 'Summary');
  const { rowCount } = await query('UPDATE bookings SET lawyer_summary = $3, summary_updated_at = now(), updated_at = now() WHERE id = $1 AND lawyer_id = $2', [id, req.user.id, summary]);
  if (!rowCount) throw notFound('Booking not found.');
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- reviews
r.post('/:id/review', requireRole('client'), ah(async (req, res) => {
  const id = loadId(req);
  const rating = v.int(req.body?.rating, 'Rating', { min: 1, max: 5 });
  const comment = v.str(req.body?.comment, 'Comment', { max: 1000, optional: true });
  await tx(async (db) => {
    const { rows: [b] } = await db.query('SELECT * FROM bookings WHERE id = $1 AND client_id = $2 FOR UPDATE', [id, req.user.id]);
    if (!b) throw notFound('Booking not found.');
    if (b.status !== 'completed') throw conflict('You can review a lawyer after the consultation is completed.', 'not_reviewable');
    try {
      await db.query('INSERT INTO reviews (booking_id, client_id, lawyer_id, rating, comment) VALUES ($1,$2,$3,$4,$5)',
        [id, req.user.id, b.lawyer_id, rating, comment]);
    } catch (err) {
      if (err.code === '23505') throw conflict('You have already reviewed this consultation.', 'already_reviewed');
      throw err;
    }
    await db.query(
      `UPDATE lawyer_profiles SET rating_count = s.n, rating_avg = s.avg, updated_at = now()
         FROM (SELECT count(*) AS n, round(avg(rating)::numeric, 2) AS avg FROM reviews WHERE lawyer_id = $1) s
        WHERE user_id = $1`, [b.lawyer_id]);
    await audit(db, req.user.id, 'review.created', 'booking', id, { rating });
  });
  res.status(201).json({ ok: true });
}));

export default r;
