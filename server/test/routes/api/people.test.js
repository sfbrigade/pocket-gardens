import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';

import { authenticate, build } from '#test/helper.js';

test('/api/people', async (t) => {
  const app = await build(t);
  let adminHeaders;
  t.beforeEach(async () => { adminHeaders = await authenticate(app, 'admin.user@test.com'); });

  await t.test('POST saves a discoverable phone-only Person without an account', async () => {
    const response = await app.inject().post('/api/people').headers(adminHeaders).payload({
      firstName: '  Ren  ',
      phone: '(415) 555-0100',
      homeZipCode: '02108',
      participationAreas: '  Mission and Bernal Heights  ',
    });

    assert.equal(response.statusCode, StatusCodes.CREATED, response.body);
    const person = response.json();
    assert.deepEqual(person, {
      id: person.id,
      firstName: 'Ren',
      lastName: null,
      email: null,
      phone: '(415) 555-0100',
      hasAccount: false,
      homeZipCode: '02108',
      participationAreas: 'Mission and Bernal Heights',
      assignedPlots: [],
      account: null,
    });

    const detail = await app.inject().get(`/api/people/${person.id}`).headers(adminHeaders);
    assert.deepEqual(detail.json(), person);
    const search = await app.inject().get('/api/people').query({ search: '555-0100' }).headers(adminHeaders);
    assert.ok(search.json().some(({ id }) => id === person.id));
  });

  await t.test('POST reuses imported ZIPs and deduplicates simultaneous app-owned ZIPs', async () => {
    const importedZip = await app.prisma.zipCode.create({ data: { airtableId: 'recPostalCode', code: '94110' } });
    const create = (firstName, homeZipCode) => app.inject().post('/api/people').headers(adminHeaders).payload({
      firstName, email: 'alex@example.com', phone: '+1 (415) 555-0111', homeZipCode,
    });

    const [imported, appZipOne, appZipTwo] = await Promise.all([
      create('Alex', '94110'), create('Ren', '02108'), create('Jo', '02108'),
    ]);

    for (const response of [imported, appZipOne, appZipTwo]) {
      assert.equal(response.statusCode, StatusCodes.CREATED, response.body);
      assert.equal(response.json().email, 'alex@example.com');
      assert.equal(response.json().phone, '+1 (415) 555-0111');
    }

    const saved = await app.prisma.person.findUnique({ where: { id: imported.json().id } });
    assert.equal(saved.airtableId, null);
    assert.equal(saved.userId, null);
    assert.equal(saved.homeZipId, importedZip.id);
    assert.equal(await app.prisma.zipCode.count({ where: { code: '02108', airtableId: null } }), 1);
  });

  await t.test('POST is restricted to Staff/Admin', async () => {
    const create = () => app.inject().post('/api/people').payload({ firstName: 'Jo', email: 'jo@example.com' });
    assert.equal((await create()).statusCode, StatusCodes.UNAUTHORIZED);
    const headers = await authenticate(app, 'regular.user@test.com');
    assert.equal((await create().headers(headers)).statusCode, StatusCodes.FORBIDDEN);
  });

  await t.test('GET /:id', async (t) => {
    await t.test('returns assigned plots for a Person', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const plot = await app.prisma.plot.findFirst({
        where: { name: 'Alpha Garden' },
      });

      await app.prisma.plotAssignedVolunteer.create({
        data: {
          personId: person.id,
          plotId: plot.id,
        },
      });

      const response = await app.inject({
        url: `/api/people/${person.id}`
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);

      assert.deepStrictEqual(data.assignedPlots, [
        {
          id: plot.id,
          displayId: 'PG-0001',
          name: 'Alpha Garden',
          streetAddress: '100 Test St',
          stage: 'active',
        },
      ]);
    });

    await t.test('requires authentication', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject({
        url: `/api/people/${person.id}`
      });

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNAUTHORIZED);
    });

    await t.test('forbids non-admin users', async (t) => {
      const userHeaders = await authenticate(app, 'regular.user@test.com');

      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject({
        url: `/api/people/${person.id}`
      }).headers(userHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.FORBIDDEN);
    });
  });

  await t.test('PATCH /:id', async (t) => {
    await t.test('updates Person information', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        firstName: '  Mary   Jane  ',
        lastName: '  De   Leon  ',
        email: ' UPDATED@example.com ',
        phone: '555-222-2222',
        homeZipCode: ' 02108 ',
        participationAreas: '  Mission and Bernal Heights  ',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);

      assert.deepStrictEqual(data.id, person.id);
      assert.deepStrictEqual(data.firstName, 'Mary Jane');
      assert.deepStrictEqual(data.lastName, 'De Leon');
      assert.deepStrictEqual(data.email, 'updated@example.com');
      assert.deepStrictEqual(data.phone, '555-222-2222');
      assert.deepStrictEqual(data.homeZipCode, '02108');
      assert.deepStrictEqual(data.participationAreas, 'Mission and Bernal Heights');
      assert.deepStrictEqual(data.hasAccount, false);

      const detail = await app.inject().get(`/api/people/${person.id}`).headers(adminHeaders);

      assert.deepStrictEqual(detail.statusCode, StatusCodes.OK);
      assert.deepStrictEqual(detail.json(), data);
    });

    await t.test('preserves fields omitted from the request', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const zipCode = await app.prisma.zipCode.create({
        data: {
          airtableId: 'recTestHomeZip',
          code: '94110',
        },
      });

      await app.prisma.person.update({
        where: { id: person.id },
        data: {
          homeZipId: zipCode.id,
          participationAreas: 'Mission',
        },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'new@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.deepStrictEqual(updated.firstName, person.firstName);
      assert.deepStrictEqual(updated.lastName, person.lastName);
      assert.deepStrictEqual(updated.email, 'new@example.com');
      assert.deepStrictEqual(updated.phone, person.phone);
      assert.deepStrictEqual(updated.homeZipId, zipCode.id);
      assert.deepStrictEqual(updated.participationAreas, 'Mission');
    });

    await t.test('allows optional Person information to be cleared', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const zipCode = await app.prisma.zipCode.create({
        data: {
          airtableId: 'recTestHomeZip',
          code: '94110',
        },
      });

      await app.prisma.person.update({
        where: { id: person.id },
        data: { homeZipId: zipCode.id },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        homeZipCode: null,
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.homeZipCode, null);

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });
      assert.deepStrictEqual(updated.homeZipId, null);

      const existingZip = await app.prisma.zipCode.findUnique({
        where: { id: zipCode.id },
      });

      assert.deepStrictEqual(existingZip, zipCode);
    });

    await t.test('allows contact information to change when one contact method remains', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      for (const [existing, fields] of [
        [
          { email: 'alice@example.com', phone: '4155550100' },
          { email: null },
        ],
        [
          { email: 'alice@example.com', phone: '4155550100' },
          { phone: null },
        ],
        [
          { email: 'alice@example.com', phone: null },
          { email: null, phone: '4155550100' },
        ],
      ]) {
        await app.prisma.person.update({
          where: { id: person.id },
          data: existing,
        });

        const response = await app.inject().patch(`/api/people/${person.id}`).payload(fields).headers(adminHeaders);

        assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

        const updated = await app.prisma.person.findUnique({
          where: { id: person.id },
        });

        const expected = { ...existing, ...fields };

        assert.deepStrictEqual(updated.email, expected.email);
        assert.deepStrictEqual(updated.phone, expected.phone);
      }
    });

    await t.test('returns 422 when required first name is missing', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      await app.prisma.person.update({
        where: { id: person.id },
        data: { firstName: null },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.ok(response.json().errors.some(error => error.path === 'firstName'));

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.deepStrictEqual(updated.firstName, null);
      assert.deepStrictEqual(updated.email, person.email);
    });

    await t.test('returns 422 when all contact information is removed', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      for (const [existing, fields] of [
        [
          { email: 'alice@example.com', phone: '4155550100' },
          { email: null, phone: null },
        ],
        [
          { email: 'alice@example.com', phone: null },
          { email: null },
        ],
        [
          { email: null, phone: '4155550100' },
          { phone: null },
        ],
      ]) {
        await app.prisma.person.update({
          where: { id: person.id },
          data: existing,
        });

        const response = await app.inject().patch(`/api/people/${person.id}`).payload(fields).headers(adminHeaders);

        assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
        assert.ok(response.json().errors.some(error => error.path === '_form'));

        const updated = await app.prisma.person.findUnique({
          where: { id: person.id },
        });

        assert.deepStrictEqual(updated.email, existing.email);
        assert.deepStrictEqual(updated.phone, existing.phone);
      }
    });

    await t.test('prevents simultaneous updates from removing all contact information', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      await app.prisma.person.update({
        where: { id: person.id },
        data: {
          email: 'alice@example.com',
          phone: '4155550100',
        },
      });

      const responses = await Promise.all([
        app.inject().patch(`/api/people/${person.id}`).payload({
          email: null,
        }).headers(adminHeaders),
        app.inject().patch(`/api/people/${person.id}`).payload({
          phone: null,
        }).headers(adminHeaders),
      ]);

      const statusCodes = responses.map(response => response.statusCode).sort();

      assert.deepStrictEqual(statusCodes, [
        StatusCodes.OK,
        StatusCodes.UNPROCESSABLE_ENTITY,
      ]);

      const invalid = responses.find(response =>
        response.statusCode === StatusCodes.UNPROCESSABLE_ENTITY
      );

      assert.ok(invalid.json().errors.some(error => error.path === '_form'));

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.ok(updated.email || updated.phone);
    });

    await t.test('allows simultaneous updates to different Person fields', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const responses = await Promise.all([
        app.inject().patch(`/api/people/${person.id}`).payload({
          firstName: 'Alicia',
        }).headers(adminHeaders),
        app.inject().patch(`/api/people/${person.id}`).payload({
          participationAreas: 'Mission',
        }).headers(adminHeaders),
      ]);

      for (const response of responses) {
        assert.deepStrictEqual(response.statusCode, StatusCodes.OK);
      }

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.deepStrictEqual(updated.firstName, 'Alicia');
      assert.deepStrictEqual(updated.participationAreas, 'Mission');
    });

    await t.test('requires authentication', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
      });

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNAUTHORIZED);
    });

    await t.test('forbids non-admin users', async (t) => {
      const userHeaders = await authenticate(app, 'regular.user@test.com');

      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
      }).headers(userHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.FORBIDDEN);
    });
  });

  await t.test('GET /', async (t) => {
    await t.test('returns a list of People', async (t) => {
      const response = await app.inject({
        url: '/api/people'
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);
      assert.strictEqual(response.headers['cache-control'], 'private, no-store');
      assert.strictEqual(response.headers['x-next-offset'], undefined);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.length, 5);
      assert.deepStrictEqual(data[0].firstName, 'Alex');
      assert.deepStrictEqual(data[1].firstName, 'Bob');
      assert.deepStrictEqual(data[2].firstName, 'Alice');
      assert.deepStrictEqual(data[3].firstName, 'Bailey');
      assert.deepStrictEqual(data[4].firstName, 'Community');
      assert.deepStrictEqual(data[4].lastName, 'Volunteer');
    });

    await t.test('paginates with offset, pageSize, and X-Next-Offset and rejects invalid parameters', async () => {
      const first = await app.inject({
        url: '/api/people',
        query: { offset: '0', pageSize: '2' },
      }).headers(adminHeaders);
      assert.strictEqual(first.statusCode, StatusCodes.OK, first.body);
      assert.strictEqual(first.headers['x-next-offset'], '2');
      assert.deepStrictEqual(first.json().map(({ firstName }) => firstName), ['Alex', 'Bob']);

      const middle = await app.inject({
        url: '/api/people',
        query: { offset: '2', pageSize: '2' },
      }).headers(adminHeaders);
      assert.strictEqual(middle.statusCode, StatusCodes.OK, middle.body);
      assert.strictEqual(middle.headers['x-next-offset'], '4');
      assert.deepStrictEqual(middle.json().map(({ firstName }) => firstName), ['Alice', 'Bailey']);

      const last = await app.inject({
        url: '/api/people',
        query: { offset: '4', pageSize: '2' },
      }).headers(adminHeaders);
      assert.strictEqual(last.statusCode, StatusCodes.OK, last.body);
      assert.strictEqual(last.headers['x-next-offset'], undefined);
      assert.strictEqual(last.headers['x-total-count'], '5');
      assert.deepStrictEqual(last.json().map(({ firstName }) => firstName), ['Community']);

      const filteredFirst = await app.inject({
        url: '/api/people',
        query: { search: 'Volunteer', offset: '0', pageSize: '1' },
      }).headers(adminHeaders);
      assert.strictEqual(filteredFirst.statusCode, StatusCodes.OK, filteredFirst.body);
      assert.strictEqual(filteredFirst.headers['x-next-offset'], '1');
      assert.strictEqual(filteredFirst.headers['x-total-count'], '2');
      assert.deepStrictEqual(filteredFirst.json().map(({ firstName }) => firstName), ['Bailey']);

      const empty = await app.inject({ url: '/api/people', query: { search: 'NoSuchPerson' } }).headers(adminHeaders);
      assert.strictEqual(empty.statusCode, StatusCodes.OK, empty.body);
      assert.strictEqual(empty.headers['x-total-count'], '0');
      assert.deepStrictEqual(empty.json(), []);

      for (const query of [{ offset: '-1' }, { pageSize: '0' }, { pageSize: '101' }, { pageSize: 'abc' }]) {
        const invalid = await app.inject({ url: '/api/people', query }).headers(adminHeaders);
        assert.strictEqual(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, invalid.body);
        assert.strictEqual(invalid.headers['cache-control'], 'private, no-store');
      }
    });
  });

  await t.test('filters People by multi-word full name searches', async (t) => {
    for (const query of ['Alice Smith', 'Smith Alice', '  alice   smith  ']) {
      const response = await app.inject({
        url: `/api/people?search=${encodeURIComponent(query)}`
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.length, 1);
      assert.deepStrictEqual(data[0].firstName, 'Alice');
      assert.deepStrictEqual(data[0].lastName, 'Smith');
    }

    const community = await app.inject({
      url: '/api/people?search=Community%20Volunteer'
    }).headers(adminHeaders);
    assert.deepStrictEqual(community.statusCode, StatusCodes.OK);
    const communityData = JSON.parse(community.payload);
    assert.deepStrictEqual(communityData.length, 1);
    assert.deepStrictEqual(communityData[0].firstName, 'Community');
    assert.deepStrictEqual(communityData[0].lastName, 'Volunteer');
  });

  await t.test('searches emails case-insensitively', async (t) => {
    const response = await app.inject({
      url: '/api/people?search=ALICE@EXAMPLE.COM'
    }).headers(adminHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.length, 1);
    assert.deepStrictEqual(data[0].email, 'alice@example.com');
  });

  await t.test('requires authentication', async (t) => {
    const response = await app.inject({
      url: '/api/people'
    });

    assert.deepStrictEqual(response.statusCode, StatusCodes.UNAUTHORIZED);
    assert.strictEqual(response.headers['cache-control'], 'private, no-store');
  });

  await t.test('forbids non-admin users', async (t) => {
    const userHeaders = await authenticate(app, 'regular.user@test.com');

    const response = await app.inject({
      url: '/api/people'
    }).headers(userHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.FORBIDDEN);
    assert.strictEqual(response.headers['cache-control'], 'private, no-store');
  });
});
