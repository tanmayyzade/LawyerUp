import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, login, resetDb, pool } from './helpers.js';

before(resetDb);
after(() => pool.end());

test('contact messages are validated and only staff can read them', async () => {
  const body = { email: 'visitor@example.com', subject: 'Booking', message: 'How do I reschedule?' };
  await request(app).post('/api/contact').send({ ...body, message: ' ' }).expect(400);
  await request(app).post('/api/contact').send(body).expect(201);
  await request(app).get('/api/admin/support').expect(401);
  const client = await login('client@lawyerup.dev');
  await client.get('/api/admin/support').expect(403);
  const admin = await login('admin@lawyerup.dev');
  const { body: { messages } } = await admin.get('/api/admin/support').expect(200);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].message, body.message);
});
