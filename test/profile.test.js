import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { app, newClient, pool } from './helpers.js';

before(async () => {
  const { resetDb } = await import('./helpers.js');
  await resetDb();
});
after(() => pool.end());

test('profile settings update personal details, verify email changes, and show KYC status', async () => {
  const agent = await newClient('Profile User', { kyc: false });
  const saved = await agent.put('/api/auth/profile').send({ name: 'Updated Profile User', phone: '9811122233' });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.user.name, 'Updated Profile User');
  assert.equal(saved.body.user.phone, '+919811122233');

  const requested = await agent.post('/api/auth/profile/email/request').send({ email: 'updated.profile@example.com' });
  assert.equal(requested.status, 200);
  assert.ok(requested.body.devCode);
  const confirmed = await agent.post('/api/auth/profile/email/confirm').send({ email: 'updated.profile@example.com', code: requested.body.devCode });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.user.email, 'updated.profile@example.com');
  assert.equal(confirmed.body.user.emailVerified, true);

  const kyc = await agent.post('/api/auth/kyc/start').send({});
  assert.equal(kyc.status, 200);
  assert.equal(kyc.body.kycStatus, 'verified');
  const me = await agent.get('/api/auth/me');
  assert.equal(me.body.user.kycStatus, 'verified');
  assert.equal(me.body.user.kycProvider, 'sandbox');
});
