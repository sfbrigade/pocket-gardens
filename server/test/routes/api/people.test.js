import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';

import { authenticate, build } from '#test/helper.js';

test('/api/people', async (t) => {
  const app = await build(t);
  let adminHeaders;
  t.beforeEach(async () => { adminHeaders = await authenticate(app, 'admin.user@test.com', 'test'); });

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
      hasPendingInvite: false,
      homeZipCode: '02108',
      participationAreas: 'Mission and Bernal Heights',
      assignedPlots: [],
      account: null,
      pendingInvite: null,
    });

    const detail = await app.inject().get(`/api/people/${person.id}`).headers(adminHeaders);
    assert.deepEqual(detail.json(), person);
    const search = await app.inject().get('/api/people').query({ search: '555-0100' }).headers(adminHeaders);
    assert.ok(search.json().some(({ id }) => id === person.id));
  });

  await t.test('POST creates an email-only Person and validates supplied details', async () => {
    const create = (payload) => app.inject().post('/api/people').headers(adminHeaders).payload(payload);
    const response = await create({
      firstName: ' Jo   Ann ',
      lastName: ' de   la Cruz ',
      email: '  JO@example.com ',
      phone: '  ',
      homeZipCode: '',
      participationAreas: ' ',
    });
    assert.equal(response.statusCode, StatusCodes.CREATED, response.body);
    const person = response.json();
    assert.equal(person.firstName, 'Jo Ann');
    assert.equal(person.lastName, 'de la Cruz');
    assert.equal(person.homeZipCode, null);
    assert.equal(person.participationAreas, null);
    assert.equal(person.email, 'jo@example.com');
    assert.equal(person.phone, null);

    for (const [fields, path] of [
      [{ firstName: ' ', email: 'jo@example.com' }, 'firstName'],
      [{ firstName: 'Jo' }, '_form'],
      [{ firstName: 'Jo' + ' '.repeat(98) + 'Ann', email: 'jo@example.com' }, 'firstName'],
      [{ firstName: 'Jo', phone: ' ', email: ' ' }, '_form'],
      [{ firstName: 'Jo', email: 'not-an-email' }, 'email'],
      [{ firstName: 'Jo', phone: 'extension 123' }, 'phone'],
      [{ firstName: 'Jo', email: 'jo@example.com', homeZipCode: '1234' }, 'homeZipCode'],
      [{ firstName: 'Jo', email: 'jo@example.com', userId: person.id }, 'body'],
    ]) {
      const invalid = await create(fields);
      assert.equal(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, invalid.body);
      assert.ok(invalid.json().errors.some(error => error.path === path), invalid.body);
    }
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
    const headers = await authenticate(app, 'regular.user@test.com', 'test');
    assert.equal((await create().headers(headers)).statusCode, StatusCodes.FORBIDDEN);
  });

  await t.test('GET /:id', async (t) => {
    await t.test('returns a Person by id', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject({
        url: `/api/people/${person.id}`,
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.id, person.id);
      assert.deepStrictEqual(data.firstName, 'Alice');
      assert.deepStrictEqual(data.lastName, 'Smith');
      assert.strictEqual(Object.hasOwn(data, 'name'), false);
      assert.deepStrictEqual(data.homeZipCode, null);
      assert.deepStrictEqual(data.assignedPlots, []);
    });

    await t.test('returns home ZIP code for a Person', async (t) => {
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

      const response = await app.inject({
        url: `/api/people/${person.id}`,
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.homeZipCode, '94110');
    });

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
          name: 'Alpha Garden',
          streetAddress: '100 Test St',
          stage: 'active',
        },
      ]);
    });

    await t.test('returns 404 when Person does not exist', async (t) => {
      const response = await app.inject({
        url: '/api/people/00000000-0000-4000-8000-000000000000'
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.NOT_FOUND);
    });

    await t.test('returns 422 when Person id is invalid', async (t) => {
      const response = await app.inject({
        url: '/api/people/not-a-uuid',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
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
      const userHeaders = await authenticate(app, 'regular.user@test.com', 'test');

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
    await t.test('updates email and phone in Person record', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
        phone: '555-222-2222',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.id, person.id);
      assert.deepStrictEqual(data.email, 'updated@example.com');
      assert.deepStrictEqual(data.phone, '555-222-2222');

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.deepStrictEqual(updated.email, 'updated@example.com');
      assert.deepStrictEqual(updated.phone, '555-222-2222');
    });

    await t.test('preserves fields omitted from the request', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'new@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.deepStrictEqual(updated.email, 'new@example.com');
      assert.deepStrictEqual(updated.phone, person.phone);
      assert.deepStrictEqual(updated.firstName, person.firstName);
      assert.deepStrictEqual(updated.lastName, person.lastName);
    });

    await t.test('allows email and phone to be cleared', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: null,
        phone: null,
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.email, null);
      assert.deepStrictEqual(data.phone, null);

      const updated = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      assert.deepStrictEqual(updated.email, null);
      assert.deepStrictEqual(updated.phone, null);
    });

    await t.test('preserves associated User information when updating a Person', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const user = await app.prisma.user.findUnique({
        where: { id: 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5' },
      });

      await app.prisma.person.update({
        where: { id: person.id },
        data: { userId: user.id },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
        phone: '555-222-2222',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const updatedPerson = await app.prisma.person.findUnique({
        where: { id: person.id },
      });

      const updatedUser = await app.prisma.user.findUnique({
        where: { id: user.id },
      });

      assert.deepStrictEqual(updatedPerson.email, 'updated@example.com');
      assert.deepStrictEqual(updatedPerson.phone, '555-222-2222');
      assert.deepStrictEqual(updatedPerson.userId, user.id);
      assert.deepStrictEqual(updatedUser, user);
    });

    await t.test('preserves assigned plots when updating a Person', async (t) => {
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

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);

      assert.deepStrictEqual(data.email, 'updated@example.com');
      assert.deepStrictEqual(data.assignedPlots, [
        {
          id: plot.id,
          name: 'Alpha Garden',
          streetAddress: '100 Test St',
          stage: 'active',
        },
      ]);

      const assignedPlots = await app.prisma.plotAssignedVolunteer.findMany({
        where: { personId: person.id },
      });

      assert.deepStrictEqual(assignedPlots.length, 1);
      assert.deepStrictEqual(assignedPlots[0].plotId, plot.id);
    });

    await t.test('preserves maintenance records when updating a Person', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alex', lastName: 'Gardener' },
      });

      const records = await app.prisma.maintenanceRecord.findMany({
        where: { volunteerId: person.id },
      });

      assert.deepStrictEqual(records.length, 1);

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'updated@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.email, 'updated@example.com');

      const updatedRecords = await app.prisma.maintenanceRecord.findMany({
        where: { volunteerId: person.id },
      });

      assert.deepStrictEqual(updatedRecords, records);
    });

    await t.test('returns 422 when email is invalid', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        email: 'invalid-email',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    });

    await t.test('returns 422 when phone is empty', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        phone: '',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    });

    await t.test('returns 422 when request body is empty', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({}).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    });

    await t.test('disallows updates to unsupported Person fields', async (t) => {
      const person = await app.prisma.person.findFirst({
        where: { firstName: 'Alice', lastName: 'Smith' },
      });

      const response = await app.inject().patch(`/api/people/${person.id}`).payload({
        userId: 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    });

    await t.test('returns 404 when Person does not exist', async (t) => {
      const response = await app.inject().patch('/api/people/00000000-0000-4000-8000-000000000000').payload({
        email: 'updated@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.NOT_FOUND);
    });

    await t.test('returns 422 when Person id is invalid', async (t) => {
      const response = await app.inject().patch('/api/people/not-a-uuid').payload({
        email: 'updated@example.com',
      }).headers(adminHeaders);

      assert.deepStrictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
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
      const userHeaders = await authenticate(app, 'regular.user@test.com', 'test');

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

      const data = JSON.parse(response.payload);
      assert.deepStrictEqual(data.length, 5);
      assert.deepStrictEqual(data[0].firstName, 'Alex');
      assert.deepStrictEqual(data[1].firstName, 'Bob');
      assert.deepStrictEqual(data[2].firstName, 'Alice');
      assert.deepStrictEqual(data[3].firstName, 'Bailey');
      assert.deepStrictEqual(data[4].firstName, 'Community');
      assert.deepStrictEqual(data[4].lastName, 'Volunteer');
      assert.ok(data.every((person) => !Object.hasOwn(person, 'name')));
    });
  });

  await t.test('filters People by search', async (t) => {
    const response = await app.inject({
      url: '/api/people?search=Smith'
    }).headers(adminHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.length, 1);
    assert.deepStrictEqual(data[0].firstName, 'Alice');
    assert.deepStrictEqual(data[0].lastName, 'Smith');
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

  await t.test('treats whitespace-only search as unfiltered', async (t) => {
    const response = await app.inject({
      url: '/api/people?search=%20%20%20'
    }).headers(adminHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.OK);
    assert.deepStrictEqual(JSON.parse(response.payload).length, 5);
  });

  await t.test('searches People case-insensitively', async (t) => {
    const response = await app.inject({
      url: '/api/people?search=bailey'
    }).headers(adminHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.length, 1);
    assert.deepStrictEqual(data[0].firstName, 'Bailey');
    assert.deepStrictEqual(data[0].lastName, 'Volunteer');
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

  await t.test('returns an empty list when no People match', async (t) => {
    const response = await app.inject({
      url: '/api/people?search=Nonexistent'
    }).headers(adminHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data, []);
  });

  await t.test('paginates People', async (t) => {
    const response = await app.inject({
      url: '/api/people?page=2&perPage=1'
    }).headers(adminHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.length, 1);
    assert.deepStrictEqual(data[0].firstName, 'Bob');
  });

  await t.test('requires authentication', async (t) => {
    const response = await app.inject({
      url: '/api/people'
    });

    assert.deepStrictEqual(response.statusCode, StatusCodes.UNAUTHORIZED);
  });

  await t.test('forbids non-admin users', async (t) => {
    const userHeaders = await authenticate(app, 'regular.user@test.com', 'test');

    const response = await app.inject({
      url: '/api/people'
    }).headers(userHeaders);

    assert.deepStrictEqual(response.statusCode, StatusCodes.FORBIDDEN);
  });
});
