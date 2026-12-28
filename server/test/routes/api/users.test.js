import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';

import { assetExists, authenticate, build, upload } from '#test/helper.js';

test('/api/users', async (t) => {
  const app = await build(t);
  let userHeaders;
  t.beforeEach(async () => { userHeaders = await authenticate(app, 'regular.user@test.com'); });
  const { prisma } = app;

  await t.test('GET /', async (t) => {
    await t.test('lists users in deterministic name/email order for administrators without private auth fields', async () => {
      const adminHeaders = await authenticate(app, 'admin.user@test.com');
      const response = await app.inject({ url: '/api/users', headers: adminHeaders });
      assert.strictEqual(response.statusCode, StatusCodes.OK, response.body);
      assert.strictEqual(response.headers['cache-control'], 'private, no-store');
      assert.strictEqual(response.headers['x-next-offset'], undefined);

      const users = response.json();
      assert.deepStrictEqual(
        users.map(({ firstName, lastName, email, isAdmin, banned }) => ({ firstName, lastName, email, isAdmin, banned })),
        [
          { firstName: 'Admin', lastName: 'User', email: 'admin.user@test.com', isAdmin: true, banned: false },
          { firstName: 'Another', lastName: 'User', email: 'another.user@test.com', isAdmin: false, banned: false },
          { firstName: 'Deactivated', lastName: 'User', email: 'deactivated.user@test.com', isAdmin: false, banned: true },
          { firstName: 'Regular', lastName: 'User', email: 'regular.user@test.com', isAdmin: false, banned: false },
        ]
      );
      for (const user of users) {
        assert.strictEqual(Object.hasOwn(user, 'role'), false);
        assert.strictEqual(Object.hasOwn(user, 'banReason'), false);
      }
    });

    await t.test('paginates with offset, pageSize, and X-Next-Offset and rejects invalid parameters', async () => {
      const adminHeaders = await authenticate(app, 'admin.user@test.com');

      const first = await app.inject({ url: '/api/users', query: { offset: '0', pageSize: '2' }, headers: adminHeaders });
      assert.strictEqual(first.statusCode, StatusCodes.OK, first.body);
      assert.strictEqual(first.headers['x-next-offset'], '2');
      assert.strictEqual(first.headers['x-total-count'], '4');
      assert.deepStrictEqual(first.json().map(({ firstName }) => firstName), ['Admin', 'Another']);

      const second = await app.inject({ url: '/api/users', query: { offset: '2', pageSize: '2' }, headers: adminHeaders });
      assert.strictEqual(second.statusCode, StatusCodes.OK, second.body);
      assert.strictEqual(second.headers['x-next-offset'], undefined);
      assert.strictEqual(second.headers['x-total-count'], '4');
      assert.deepStrictEqual(second.json().map(({ firstName }) => firstName), ['Deactivated', 'Regular']);

      for (const query of [{ offset: '-1' }, { pageSize: '0' }, { pageSize: '101' }, { offset: '1.5' }]) {
        const invalid = await app.inject({ url: '/api/users', query, headers: adminHeaders });
        assert.strictEqual(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, invalid.body);
        assert.strictEqual(invalid.headers['cache-control'], 'private, no-store');
      }
    });

    await t.test('requires authentication and administrator access', async () => {
      const unauthenticated = await app.inject({ url: '/api/users' });
      assert.strictEqual(unauthenticated.statusCode, StatusCodes.UNAUTHORIZED);
      assert.strictEqual(unauthenticated.headers['cache-control'], 'private, no-store');

      const forbidden = await app.inject({ url: '/api/users', headers: userHeaders });
      assert.strictEqual(forbidden.statusCode, StatusCodes.FORBIDDEN);
      assert.strictEqual(forbidden.headers['cache-control'], 'private, no-store');
    });
  });

  await t.test('PATCH /:id', async (t) => {
    await t.test('updates attributes in user record', async (t) => {
      const response = await app.inject().patch('/api/users/dab5dff3-360d-4dbb-98dd-1990dfb5c4c5').payload({
        firstName: 'John',
        lastName: 'Doe'
      }).headers(userHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      let data = JSON.parse(response.body);
      assert.deepStrictEqual(data.firstName, 'John');
      assert.deepStrictEqual(data.lastName, 'Doe');
      assert.deepStrictEqual(data.email, 'regular.user@test.com');

      data = await prisma.user.findUnique({ where: { id: 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5' } });
      assert.deepStrictEqual(data.firstName, 'John');
      assert.deepStrictEqual(data.lastName, 'Doe');
      assert.deepStrictEqual(data.email, 'regular.user@test.com');

      assert.strictEqual(data.name, 'John Doe');
    });

    await t.test('returns the attached image in both profiles and replaces it under the canonical ID', async () => {
      const id = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
      const previous = `${crypto.randomUUID()}.jpg`;
      const image = `${crypto.randomUUID()}.jpg`;
      await upload([['640x480.jpg', previous], ['640x480.jpg', image]]);
      const initial = await app.inject().patch(`/api/users/${id}`).payload({ image: previous }).headers(userHeaders);
      assert.strictEqual(initial.statusCode, StatusCodes.OK, initial.body);
      assert.ok(await assetExists(`users/${id}/image/${previous}`));

      const response = await app.inject().patch(`/api/users/${id.toUpperCase()}`).payload({ image }).headers(userHeaders);
      assert.strictEqual(response.statusCode, StatusCodes.OK, response.body);
      const key = `users/${id}/image/${image}`;
      const saved = response.json();
      assert.strictEqual(saved.image, image);
      assert.strictEqual(saved.imageUrl, `/api/assets/${key}`);
      assert.ok(await assetExists(key));
      assert.strictEqual(await assetExists(`users/${id}/image/${previous}`), false);

      const session = await app.inject({ url: '/api/auth/get-session', headers: userHeaders });
      assert.strictEqual(session.statusCode, 200, session.body);
      const snapshot = session.json();
      assert.deepStrictEqual(Object.keys(snapshot.session).sort(), ['expiresAt', 'id', 'userId']);
      assert.strictEqual(snapshot.session.userId, id);
      assert.deepStrictEqual(snapshot.user, { ...saved, role: 'user' });
      const profile = await app.inject({ url: '/api/users/me', headers: userHeaders });
      assert.strictEqual(profile.statusCode, 200, profile.body);
      assert.deepStrictEqual(profile.json(), saved);
    });

    await t.test('profile updates reject account and access changes from members and admins', async () => {
      const id = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
      const adminHeaders = await authenticate(app, 'admin.user@test.com');
      const before = await prisma.user.findUniqueOrThrow({ where: { id } });
      for (const headers of [userHeaders, adminHeaders]) {
        for (const field of [{ email: 'changed@example.com' }, { emailVerified: false }, { isAdmin: true }, { role: 'admin' }, { banned: true }]) {
          const response = await app.inject().patch(`/api/users/${id}`)
            .headers(headers).payload({ firstName: 'Changed', ...field });
          assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, response.body);
        }
      }
      assert.deepStrictEqual(await prisma.user.findUniqueOrThrow({ where: { id } }), before);
    });

    await t.test('disallows user to update another user', async (t) => {
      const response = await app.inject().patch('/api/users/aa1fdcf6-a63c-454e-9775-2d6fd116fdb1').payload({
        firstName: 'John',
        lastName: 'Doe'
      }).headers(userHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.FORBIDDEN);
    });
  });
});
