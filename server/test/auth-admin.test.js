import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, mailToken, nodemailerMock, verifiedAdmin, verifiedUser } from '#test/helper.js';

test('Better Auth administration', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const mail = nodemailerMock.mock;

  await t.test('administrators cannot remove their own admin access, including the sole administrator', async () => {
    const admin = await verifiedAdmin(app);
    assert.equal(await prisma.user.count({ where: { role: 'admin' } }), 1);
    for (const userId of [admin.user.id, admin.user.id.toUpperCase(), `{${admin.user.id}}`, admin.user.id.replaceAll('-', '')]) {
      for (const role of ['user', ['user'], []]) {
        const response = await app.inject().post('/api/auth/admin/set-role')
          .headers({ origin: process.env.BASE_URL, ...admin.headers })
          .payload({ userId, role });
        assert.equal(response.statusCode, 400, `${userId}: ${response.body}`);
        assert.equal(response.json().code, 'SELF_DEMOTION_NOT_ALLOWED');
      }
    }
    assert.equal((await prisma.user.findUnique({ where: { id: admin.user.id } })).role, 'admin');
    assert.equal((await app.inject({ url: '/api/users', headers: admin.headers })).statusCode, 200);
  });

  await t.test('promotions and demotions immediately change access for existing sessions', async () => {
    const admin = await verifiedAdmin(app);
    const member = await verifiedUser(app);
    assert.equal((await app.inject({ url: '/api/users', headers: member.headers })).statusCode, 403);
    for (const [role, expectedStatus] of [['admin', 200], ['user', 403]]) {
      const response = await app.inject().post('/api/auth/admin/set-role')
        .headers({ origin: process.env.BASE_URL, ...admin.headers })
        .payload({ userId: member.user.id, role });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal((await prisma.user.findUnique({ where: { id: member.user.id } })).role, role);
      const session = (await app.inject({ url: '/api/auth/get-session', headers: member.headers })).json();
      assert.equal(session.user.role, role);
      assert.equal(session.user.isAdmin, role === 'admin');
      assert.equal((await app.inject({ url: '/api/users', headers: member.headers })).statusCode, expectedStatus);
      assert.deepEqual((await app.inject({ url: '/api/plots/capabilities', headers: member.headers })).json(), {
        canCreatePlot: true, canAssignCarers: role === 'admin',
      });
    }
  });

  await t.test('unverified accounts cannot receive an admin role until verified via magic link', async () => {
    const admin = await verifiedAdmin(app);
    const created = await app.auth.api.createUser({
      body: { name: 'Pending User', email: 'pending@example.com', data: { firstName: 'Pending', lastName: 'User' } },
    });
    const userId = created.user.id;
    for (const role of ['admin', ['admin'], ['user', 'admin']]) {
      const response = await app.inject().post('/api/auth/admin/set-role')
        .headers({ origin: process.env.BASE_URL, ...admin.headers }).payload({ userId, role });
      assert.equal(response.statusCode, 400, response.body);
      assert.equal(response.json().code, 'TARGET_EMAIL_NOT_VERIFIED');
      assert.equal((await prisma.user.findUnique({ where: { id: userId } })).role, 'user');
    }
    assert.equal((await app.inject().post('/api/auth/sign-in/magic-link')
      .headers({ origin: process.env.BASE_URL }).payload({ email: 'pending@example.com' })).statusCode, 200);
    assert.equal((await app.inject(`/api/auth/magic-link/verify?token=${encodeURIComponent(await mailToken(mail))}`)).statusCode, 200);
    assert.equal((await app.inject().post('/api/auth/admin/set-role')
      .headers({ origin: process.env.BASE_URL, ...admin.headers }).payload({ userId, role: 'admin' })).statusCode, 200);
  });

  await t.test('unauthorized callers cannot change roles or discover verification status', async () => {
    const member = await verifiedUser(app);
    const pending = await app.auth.api.createUser({
      body: { name: 'Pending User', email: 'pending@example.com', data: { firstName: 'Pending', lastName: 'User' } },
    });
    for (const userId of [member.user.id, pending.user.id, '11111111-1111-4111-8111-111111111111']) {
      for (const [headers, status] of [[{}, 401], [member.headers, 403]]) {
        const response = await app.inject().post('/api/auth/admin/set-role')
          .headers({ origin: process.env.BASE_URL, ...headers }).payload({ userId, role: 'admin' });
        assert.equal(response.statusCode, status, response.body);
      }
    }
    assert.equal((await prisma.user.findUnique({ where: { id: pending.user.id } })).role, 'user');
  });

  await t.test('HTTP admin creation remains forbidden while trusted bootstrap calls still work', async () => {
    const admin = await verifiedAdmin(app);
    const body = { name: 'New Admin', email: 'new.admin@example.com', role: 'admin', data: { firstName: 'New', lastName: 'Admin', emailVerified: true } };
    for (const [headers, status] of [[{}, 401], [admin.headers, 403]]) {
      const response = await app.inject().post('/api/auth/admin/create-user')
        .headers({ origin: process.env.BASE_URL, ...headers }).payload(body);
      assert.equal(response.statusCode, status, response.body);
    }
    assert.equal(await prisma.user.count({ where: { email: body.email } }), 0);
    const created = await app.auth.api.createUser({ body });
    assert.equal(created.user.role, 'admin');
    assert.equal(created.user.emailVerified, true);
  });

  await t.test('manual admin password assignment and email-change paths are unavailable', async () => {
    const admin = await verifiedAdmin(app);
    const member = await verifiedUser(app);
    for (const headers of [{}, member.headers, admin.headers]) {
      const response = await app.inject().post('/api/auth/admin/set-user-password')
        .headers({ origin: process.env.BASE_URL, ...headers })
        .payload({ userId: member.user.id, newPassword: 'a sufficiently long passphrase' });
      assert.equal(response.statusCode, 404, response.body);
    }
    assert.equal((await app.inject().post('/api/auth/admin/update-user')
      .headers({ origin: process.env.BASE_URL, ...admin.headers })
      .payload({ userId: member.user.id, data: { email: 'changed@example.com' } })).statusCode, 404);
    assert.equal((await app.inject().post('/api/auth/admin/update-user')
      .headers({ origin: process.env.BASE_URL, ...admin.headers })
      .payload({ userId: member.user.id, data: { emailVerified: true } })).statusCode, 404);
    assert.equal((await prisma.user.findUnique({ where: { id: member.user.id } })).email, member.user.email);
    assert.equal((await prisma.user.findUnique({ where: { id: member.user.id } })).emailVerified, true);
  });

  await t.test('members cannot administer roles; impersonation and deletion stay unavailable', async () => {
    const member = await verifiedUser(app);
    const admin = await verifiedAdmin(app);
    assert.equal((await app.inject().post('/api/auth/admin/set-role')
      .headers({ origin: process.env.BASE_URL, ...member.headers })
      .payload({ userId: member.user.id, role: 'admin' })).statusCode, 403);
    assert.equal((await app.inject().post('/api/auth/admin/impersonate-user')
      .headers({ origin: process.env.BASE_URL, ...admin.headers })
      .payload({ userId: member.user.id })).statusCode, 403);
    assert.equal((await app.inject().post('/api/auth/admin/remove-user')
      .headers({ origin: process.env.BASE_URL, ...admin.headers })
      .payload({ userId: member.user.id })).statusCode, 403);
  });

  await t.test('banning revokes sessions and prevents new magic-link sign-ins until unbanned', async () => {
    const admin = await verifiedAdmin(app);
    const member = await verifiedUser(app);
    assert.equal((await app.inject().post('/api/auth/admin/ban-user')
      .headers({ origin: process.env.BASE_URL, ...admin.headers })
      .payload({ userId: member.user.id })).statusCode, 200);
    const user = await prisma.user.findUnique({ where: { id: member.user.id } });
    assert.equal(user.banned, true);
    assert.equal((await app.inject({ url: '/api/auth/get-session', headers: member.headers })).json(), null);
    assert.equal((await app.inject().post('/api/auth/sign-in/magic-link')
      .headers({ origin: process.env.BASE_URL })
      .payload({ email: user.email })).statusCode, 200);
    assert.equal((await app.inject(`/api/auth/magic-link/verify?token=${encodeURIComponent(await mailToken(mail))}`)).statusCode, 403);
    assert.equal((await app.inject().post('/api/auth/admin/unban-user')
      .headers({ origin: process.env.BASE_URL, ...admin.headers })
      .payload({ userId: member.user.id })).statusCode, 200);
    assert.equal((await prisma.user.findUnique({ where: { id: member.user.id } })).banned, false);
    assert.equal((await app.inject().post('/api/auth/sign-in/magic-link')
      .headers({ origin: process.env.BASE_URL })
      .payload({ email: user.email })).statusCode, 200);
    assert.equal((await app.inject(`/api/auth/magic-link/verify?token=${encodeURIComponent(await mailToken(mail))}`)).statusCode, 200);
  });
});
