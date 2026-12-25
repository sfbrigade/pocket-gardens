import util from 'node:util';
import { exec, execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GenericContainer, Wait } from 'testcontainers';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import {
  Builder,
  fixturesIterator,
  Loader,
  Parser,
  Resolver,
} from '@sfcivictech/prisma-fixtures';
import { createClient } from '#prisma/client.js';
import { postgresImage, storageImage } from '#test/container-images.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const execAsync = util.promisify(exec);
const execFileAsync = util.promisify(execFile);

let composeNetworkPromise;

async function shouldUseComposeNetwork () {
  if (process.env.CI) return false;
  composeNetworkPromise ??= execFileAsync('docker', ['network', 'inspect', 'pocket-gardens'])
    .then(() => true)
    .catch(() => false);
  return composeNetworkPromise;
}

export async function startTestContainers () {
  // Disable the ryuk cleanup container; tests stop their containers explicitly.
  process.env.TESTCONTAINERS_RYUK_DISABLED = 'true';
  const useNetwork = await shouldUseComposeNetwork();

  let dbContainer = new PostgreSqlContainer(postgresImage);
  let storageContainer = new GenericContainer(storageImage)
    .withEntrypoint(['rustfs', '/data'])
    .withExposedPorts(9000)
    // A listening S3 port can still return plaintext 503s during storage startup.
    .withWaitStrategy(Wait.forHttp('/health/ready', 9000).forStatusCode(200));

  if (useNetwork) {
    dbContainer = dbContainer.withNetworkMode('pocket-gardens');
    storageContainer = storageContainer.withNetworkMode('pocket-gardens');
  }

  const [startedDb, startedStorage] = await Promise.all([
    dbContainer.start(),
    storageContainer.start(),
  ]);

  const stop = async () => {
    await Promise.allSettled([startedDb.stop(), startedStorage.stop()]);
  };

  try {
    const pgBaseUrl = `postgresql://${startedDb.getUsername()}:${startedDb.getPassword()}@${startedDb.getHost()}:${startedDb.getPort()}`;
    const templateDatabaseUrl = `${pgBaseUrl}/template1`;

    await execAsync(`DATABASE_URL=${templateDatabaseUrl} npx prisma migrate deploy`, {
      cwd: path.resolve(__dirname, '..'),
    });

    const templatePrisma = createClient(templateDatabaseUrl);
    try {
      const loader = new Loader();
      const resolver = new Resolver();
      const builder = new Builder(templatePrisma, new Parser());
      loader.load(path.resolve(__dirname, 'fixtures/db'));
      const fixtures = resolver.resolve(loader.fixtureConfigs);
      for (const fixture of fixturesIterator(fixtures)) {
        await builder.build(fixture);
      }
    } finally {
      await templatePrisma.$disconnect();
    }

    const storageEndpoint = `http://${startedStorage.getHost()}:${startedStorage.getMappedPort(9000)}`;
    return { pgBaseUrl, storageEndpoint, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
