import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';
import path from 'node:path';
import s3 from '#lib/s3.js';

import { assetExists, authenticate, build, upload } from '#test/helper.js';

test('/api/users', async (t) => {
  const app = await build(t);
  let adminHeaders;
  t.beforeEach(async () => { adminHeaders = await authenticate(app, 'admin.user@test.com', 'test'); });
  let userHeaders;
  t.beforeEach(async () => { userHeaders = await authenticate(app, 'regular.user@test.com', 'test'); });
  const { prisma } = app;

  await t.test('GET /', async (t) => {
    await t.test('returns a paginated, ordered list of Users', async (t) => {
      const response = await app.inject({
        url: '/api/users'
      }).headers(adminHeaders);
      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.length, 4);
      assert.deepStrictEqual(data[0].email, 'admin.user@test.com');
      assert.deepStrictEqual(data[1].email, 'another.user@test.com');
      assert.deepStrictEqual(data[2].email, 'deactivated.user@test.com');
      assert.deepStrictEqual(data[3].email, 'regular.user@test.com');
    });
  });

  await t.test('GET /me', async (t) => {
    await t.test('returns no content when unauthenticated', async (t) => {
      const response = await app.inject({
        url: '/api/users/me'
      });
      assert.deepStrictEqual(response.statusCode, StatusCodes.NO_CONTENT);
    });

    await t.test('returns user data when authenticated', async (t) => {
      const response = await app.inject({
        url: '/api/users/me'
      }).headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.body);
      const { updatedAt } = data;
      assert.deepStrictEqual(data, {
        id: '555740af-17e9-48a3-93b8-d5236dfd2c29',
        firstName: 'Admin',
        lastName: 'User',
        email: 'admin.user@test.com',
        isAdmin: true,
        emailVerified: true,
        image: null,
        imageUrl: null,
        createdAt: '2024-12-27T15:53:41.000Z',
        updatedAt,
        banned: false
      });
    });
  });

  await t.test('GET /:id', async (t) => {
    await t.test('returns a User by its id', async (t) => {
      const response = await app.inject({
        url: '/api/users/dab5dff3-360d-4dbb-98dd-1990dfb5c4c5'
      }).headers(adminHeaders);
      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data, {
        id: 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5',
        firstName: 'Regular',
        lastName: 'User',
        email: 'regular.user@test.com',
        isAdmin: false,
        emailVerified: true,
        image: null,
        imageUrl: null,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        banned: false,
      });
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

    await t.test('rejects paths and external images before touching storage', async (t) => {
      const head = t.mock.method(s3, 'headObject');
      for (const image of ['unissued.jpg', '', '.', '..', '../a.jpg', 'folder\\file.jpg', 'https://example.org/a.png']) {
        const response = await app.inject().patch('/api/users/dab5dff3-360d-4dbb-98dd-1990dfb5c4c5').payload({ image }).headers(userHeaders);
        assert.equal(response.statusCode, 422);
        assert.equal(response.json().errors[0].path, 'image');
      }
      assert.equal(head.mock.callCount(), 0);
    });

    await t.test('attaches an uploaded image', async (t) => {
      const image = '56826175-033e-4a89-8d51-8d7f602e01d9.jpg';
      await upload([['640x480.jpg', image]]);
      const response = await app.inject().patch('/api/users/dab5dff3-360d-4dbb-98dd-1990dfb5c4c5').payload({
        image
      }).headers(userHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      let data = JSON.parse(response.body);
      assert.deepStrictEqual(data.image, image);
      assert.deepStrictEqual(data.imageUrl, `/api/assets/users/${data.id}/image/${image}`);

      data = await prisma.user.findUnique({ where: { id: 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5' } });
      assert.deepStrictEqual(data.image, image);

      assert.ok(await assetExists(path.join('users', `${data.id}`, 'image', image)));
      const session = await app.inject({ url: '/api/auth/get-session', headers: userHeaders });
      const snapshot = session.json();
      assert.deepEqual(Object.keys(snapshot.session).sort(), ['expiresAt', 'id', 'userId']);
      assert.equal(snapshot.session.userId, data.id);
      assert.deepEqual(snapshot.user, { ...response.json(), role: 'user' });
      const profile = await app.inject({ url: '/api/users/me', headers: userHeaders });
      assert.strictEqual(profile.statusCode, 200, profile.body);
      assert.strictEqual(profile.json().imageUrl, `/api/assets/users/${data.id}/image/${image}`);
    });

    await t.test('replaces the image under the canonical user ID when the URL uses uppercase', async () => {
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
      assert.strictEqual(response.json().imageUrl, `/api/assets/${key}`);
      assert.ok(await assetExists(key));
      assert.strictEqual(await assetExists(`users/${id}/image/${previous}`), false);
    });

    await t.test('disallows admin attribute changes for user', async (t) => {
      const response = await app.inject().patch('/api/users/dab5dff3-360d-4dbb-98dd-1990dfb5c4c5').payload({
        isAdmin: true,
        banned: true
      }).headers(userHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    });

    await t.test('disallows user to update another user', async (t) => {
      const response = await app.inject().patch('/api/users/aa1fdcf6-a63c-454e-9775-2d6fd116fdb1').payload({
        firstName: 'John',
        lastName: 'Doe'
      }).headers(userHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.FORBIDDEN);
    });

    await t.test('requires Better Auth for credential and access changes, including admins', async () => {
      for (const payload of [{ email: 'new@example.com' }, { password: 'NewPassword123!' }, { isAdmin: true }, { banned: true }]) {
        const response = await app.inject().patch('/api/users/dab5dff3-360d-4dbb-98dd-1990dfb5c4c5').payload(payload).headers(adminHeaders);
        assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      }
    });
  });
});
