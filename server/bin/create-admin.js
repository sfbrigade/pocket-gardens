import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function createAdmin (authInstance, [firstName, lastName, email]) {
  if (!firstName || !lastName || !email) {
    throw new Error('Usage: create-admin.sh <first name> <last name> <email address>');
  }
  const result = await authInstance.api.createUser({
    body: {
      email,
      name: `${firstName} ${lastName}`,
      role: 'admin',
      data: { firstName, lastName, emailVerified: true },
    },
  });
  return result.user;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await import('../config.js');
  const [{ default: prisma }, { auth }] = await Promise.all([
    import('#prisma/client.js'),
    import('../auth.js'),
  ]);
  try {
    const user = await createAdmin(auth, process.argv.slice(2));
    console.log('Admin user created successfully.');
    console.log(`User ID: ${user.id}`);
    console.log(`Email: ${user.email}`);
    console.log(`Role: ${user.role}`);
  } catch (error) {
    console.error(error?.message || 'Failed to create admin user.');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
