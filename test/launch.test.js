import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, newClient, pool, query } from './helpers.js';
import { removeDemoData } from '../src/db/remove-demo-data.js';

before(resetDb);
after(() => pool.end());

test('going live removes every sample account and its bookings, and keeps real accounts', async () => {
  const real = await newClient('Real Person');
  // Pretend a real person signed up with their own address.
  await query(`UPDATE users SET email = 'real.person@gmail.com' WHERE id = $1`, [real.user.id]);
  const removed = await removeDemoData();
  assert.ok(removed > 20);
  const { rows: [{ n }] } = await query(`SELECT count(*)::int AS n FROM users WHERE email LIKE '%@lawyerup.dev' OR email LIKE '%@example.com'`);
  assert.equal(n, 0);
  assert.equal((await query(`SELECT count(*)::int AS n FROM bookings`)).rows[0].n, 0);
  assert.equal((await query(`SELECT count(*)::int AS n FROM lawyer_profiles`)).rows[0].n, 0);
  assert.equal((await query(`SELECT count(*)::int AS n FROM users WHERE id = $1`, [real.user.id])).rows[0].n, 1);
  assert.equal(await removeDemoData(), 0);   // second run does nothing
});

test('sender addresses are parsed for the email API', async () => {
  const { _parseFromForTests: parse } = await import('../src/providers/email.js');
  assert.deepEqual(parse('LawyerUp <lawyerup.help@gmail.com>'), { name: 'LawyerUp', email: 'lawyerup.help@gmail.com' });
  assert.deepEqual(parse('hello@x.com'), { name: 'LawyerUp', email: 'hello@x.com' });
});
