import { auth } from '../auth.js';
import prisma from '#prisma/client.js';

const [firstName, lastName, email] = process.argv.slice(2).map(value => value.trim());
try {
  // The bundled create-admin CLI always prompts for a password.
  const { user } = await auth.api.createUser({
    body: {
      email,
      name: `${firstName} ${lastName}`,
      role: 'admin',
      data: { firstName, lastName, emailVerified: true },
    },
  });
  console.log(`Created administrator ${user.email} (${user.id})`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
