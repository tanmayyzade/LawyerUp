// Removes the fictional sample data (accounts on @lawyerup.dev and @example.com, and everything
// they booked) when the site leaves demo mode. Real accounts are never touched. Safe to run repeatedly.
import { tx } from './pool.js';

const DEMO_USERS = `SELECT id FROM users WHERE email LIKE '%@lawyerup.dev' OR email LIKE '%@example.com'`;

export async function removeDemoData({ log = () => {} } = {}) {
  return tx(async (db) => {
    const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM (${DEMO_USERS}) d`);
    if (!n) return 0;
    // Bookings with a sample lawyer or sample client go, with their payments, messages and reviews.
    const b = await db.query(`DELETE FROM bookings WHERE client_id IN (${DEMO_USERS}) OR lawyer_id IN (${DEMO_USERS})`);
    await db.query(`DELETE FROM reviews WHERE client_id IN (${DEMO_USERS}) OR lawyer_id IN (${DEMO_USERS})`);
    await db.query(`UPDATE audit_log SET actor_id = NULL WHERE actor_id IN (${DEMO_USERS})`);
    await db.query(`UPDATE lawyer_profiles SET verified_by = NULL WHERE verified_by IN (${DEMO_USERS})`);
    await db.query(`UPDATE bookings SET cancelled_by = NULL WHERE cancelled_by IN (${DEMO_USERS})`);
    await db.query(`DELETE FROM messages WHERE sender_id IN (${DEMO_USERS})`);
    const u = await db.query(`DELETE FROM users WHERE id IN (${DEMO_USERS})`);
    await db.query(`DELETE FROM app_meta WHERE key LIKE 'demo%'`).catch(() => {});
    log(`removed ${u.rowCount} sample accounts and ${b.rowCount} sample bookings`);
    return u.rowCount;
  });
}
