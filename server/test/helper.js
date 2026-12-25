// This file contains code that we reuse
// between our tests.

import fs from 'node:fs/promises';
import helper from 'fastify-cli/helper.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import * as nodemailerMock from 'nodemailer-mock';

import { createClient } from '#prisma/client.js';
import { startTestContainers } from '#test/containers.js';

import s3 from '#lib/s3.js';
import mailer, { configureMailer } from '#lib/mailer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AppPath = path.join(__dirname, '..', 'app.js');
const authSecret = 'test-only-secret-with-at-least-32-characters';
// Serialize CREATE/DROP DATABASE against template1 across parallel test workers.
const TEMPLATE_LOCK_ID = 84729104;

let buildCounter = 0;

// Dependency mocks for testing
configureMailer(nodemailerMock);

// Fill in this config with all the configurations
// needed for testing the application
function config () {
  return {
    skipOverride: true // Register our application with fastify-plugin
  };
}

const pendingMail = [];

async function waitForMail () {
  await Promise.allSettled(pendingMail.splice(0));
}

// automatically build and tear down our instance
async function build (t) {
  const send = mailer.send;
  t.mock.method(mailer, 'send', (...args) => {
    const delivery = send(...args);
    pendingMail.push(delivery);
    return delivery;
  });
  t.afterEach(waitForMail);
  t.after(waitForMail);
  const cleanups = [];
  t.after(async () => {
    const errors = [];
    for (const cleanup of cleanups.toReversed()) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Test resource cleanup failed');
  });
  const smtpEnabled = process.env.SMTP_ENABLED;
  t.beforeEach(() => {
    process.env.SMTP_ENABLED = 'true';
  });
  t.after(() => {
    if (smtpEnabled === undefined) delete process.env.SMTP_ENABLED;
    else process.env.SMTP_ENABLED = smtpEnabled;
  });

  const shared = Boolean(process.env.TEST_SHARED_PG_BASE_URL && process.env.TEST_SHARED_STORAGE_ENDPOINT);
  let pgBaseUrl = process.env.TEST_SHARED_PG_BASE_URL;
  let storageEndpoint = process.env.TEST_SHARED_STORAGE_ENDPOINT;
  if (!shared) {
    const containers = await startTestContainers();
    cleanups.push(() => containers.stop());
    pgBaseUrl = containers.pgBaseUrl;
    storageEndpoint = containers.storageEndpoint;
  }

  const workerTag = `${process.pid}_${++buildCounter}`;
  const dbName = shared ? `pg_test_${workerTag}` : 'test';
  const bucket = shared ? `test-${process.pid}-${buildCounter}` : 'app';

  const adminClient = new pg.Client({ connectionString: `${pgBaseUrl}/postgres` });
  await adminClient.connect();
  cleanups.push(() => adminClient.end());

  async function withTemplateLock (work) {
    await adminClient.query('SELECT pg_advisory_lock($1)', [TEMPLATE_LOCK_ID]);
    try {
      return await work();
    } finally {
      await adminClient.query('SELECT pg_advisory_unlock($1)', [TEMPLATE_LOCK_ID]);
    }
  }

  await withTemplateLock(async () => {
    await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await adminClient.query(`CREATE DATABASE "${dbName}" TEMPLATE template1`);
  });
  if (shared) {
    cleanups.push(() => withTemplateLock(() => adminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)));
  }

  process.env.NODE_ENV ??= 'test';
  process.env.BASE_URL = 'http://localhost:3333';
  process.env.BETTER_AUTH_SECRET = authSecret;
  process.env.DATABASE_URL = `${pgBaseUrl}/${dbName}`;
  t.prisma = createClient(process.env.DATABASE_URL);
  cleanups.push(() => t.prisma.$disconnect());

  process.env.AWS_S3_ACCESS_KEY_ID = 'rustfsadmin';
  process.env.AWS_S3_SECRET_ACCESS_KEY = 'rustfsadmin';
  process.env.AWS_S3_BUCKET = bucket;
  process.env.AWS_S3_REGION = 'us-east-1';
  process.env.AWS_S3_ENDPOINT = storageEndpoint;
  await s3.createBucket(bucket);
  if (shared) {
    cleanups.push(async () => {
      await s3.deleteObjects('_test/');
      await s3.deleteObjects('_uploads/');
    });
  }

  // you can set all the options supported by the fastify CLI command
  const argv = ['--options', AppPath];

  // fastify-plugin ensures that all decorators
  // are exposed for testing purposes, this is
  // different from the production setup
  const app = await helper.build(argv, { ...config(), prisma: t.prisma });
  cleanups.push(() => app.close());

  // recreate the database from the template created above
  async function recreateDb () {
    await t.prisma.$disconnect();
    await app.prisma.$disconnect();
    await withTemplateLock(async () => {
      await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await adminClient.query(`CREATE DATABASE "${dbName}" TEMPLATE template1`);
    });
    await app.prisma.$connect();
    await t.prisma.$connect();
  }

  t.afterEach(async () => {
    // clear sent mail
    nodemailerMock.mock.reset();
    // clear test assets
    await s3.deleteObjects('_test/');
    // reset test database after each test
    return recreateDb();
  });

  return app;
}

function cookieHeaders (response) {
  return { cookie: response.cookies.map(({ name, value }) => `${name}=${value}`).join('; ') };
}

async function fixtureSession (app, user) {
  const { test } = await app.auth.$context;
  const headers = await test.getAuthHeaders({ userId: user.id });
  return { user, headers: Object.fromEntries(headers) };
}

async function authenticate (app, email) {
  const user = await app.prisma.user.findUniqueOrThrow({ where: { email } });
  return (await fixtureSession(app, user)).headers;
}

async function mailToken (mail) {
  await waitForMail();
  const text = mail.getSentMail().at(-1).text;
  const url = new URL(text.match(/http[^\s]+/)[0]);
  return url.searchParams.get('token');
}

async function verifiedUser (app) {
  const { user } = await app.auth.api.createUser({
    body: { email: 'person@example.com', name: 'Test Person', data: { firstName: 'Test', lastName: 'Person', emailVerified: true } },
  });
  return fixtureSession(app, user);
}

async function verifiedAdmin (app) {
  const user = await app.prisma.user.findUniqueOrThrow({ where: { email: 'admin.user@test.com' } });
  return fixtureSession(app, user);
}

async function upload (fixtures) {
  return Promise.all(
    fixtures.map(async ([fixture, filename]) => {
      const body = await fs.readFile(path.resolve(__dirname, `fixtures/assets/${fixture}`));
      return s3.putObject(`_uploads/${filename}`, body);
    })
  );
}

function assetExists (assetPath) {
  return s3.objectExists(assetPath);
}

export {
  assetExists,
  authenticate,
  authSecret,
  build,
  config,
  cookieHeaders,
  mailToken,
  nodemailerMock,
  upload,
  waitForMail,
  verifiedAdmin,
  verifiedUser,
};
