import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { admin, customSession, magicLink, openAPI } from 'better-auth/plugins';
import { defaultAc, userAc } from 'better-auth/plugins/admin/access';
import { authDocsEnabled } from '#lib/auth-docs.js';
import { formatUser, UserRegisterSchema } from '#models/user.js';
import mailer from '#lib/mailer.js';
import { resolvePersonForVerifiedUser } from '#lib/person-account-linking.js';

function parseRegistrationName (name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim().replace(/\s+/g, ' ');
  const space = trimmed.indexOf(' ');
  if (space === -1) return null;
  return { firstName: trimmed.slice(0, space), lastName: trimmed.slice(space + 1) };
}

async function sendAuthEmail (email, template, locals) {
  if (process.env.SMTP_ENABLED !== 'true') {
    throw new APIError('SERVICE_UNAVAILABLE', { message: 'Email delivery is unavailable.' });
  }
  try {
    await mailer.send({ message: { to: email }, template, locals });
  } catch {
    throw new APIError('SERVICE_UNAVAILABLE', { message: 'Email delivery failed. Please try again.' });
  }
}

// Construct after configuration is loaded; tests supply their own database.
export function createAuth (prisma, { baseURL = process.env.BASE_URL, secret = process.env.BETTER_AUTH_SECRET } = {}) {
  if (!secret || secret.length < 32 || secret.startsWith('replace-with-')) {
    throw new Error('Set BETTER_AUTH_SECRET to a private random value of at least 32 characters.');
  }
  if (process.env.NODE_ENV === 'production' && new URL(baseURL).protocol !== 'https:') {
    throw new Error('Authentication origins must use HTTPS in production.');
  }
  const origin = new URL(baseURL).origin;
  const magicEmailVerifications = new WeakSet();

  const appLink = (token, callbackURL) => {
    const url = new URL('/auth/magic-link', baseURL);
    url.searchParams.set('token', token);
    if (callbackURL) {
      try {
        const destination = new URL(callbackURL, baseURL);
        if (destination.origin === origin) {
          url.searchParams.set('from', `${destination.pathname}${destination.search}${destination.hash}`);
        }
      } catch {
        // An invalid destination must not prevent delivery of the login link.
      }
    }
    return url.toString();
  };

  async function sendEmail (user, template, url, request) {
    const { logger } = await auth.$context;
    const delivery = sendAuthEmail(user.email, template, { firstName: user.firstName, url });
    if (!request) return delivery;
    // Better Auth recommends not awaiting public mail delivery to avoid timing leaks.
    delivery.catch(() => logger.warn('Authentication email delivery failed.'));
  }

  async function linkVerifiedUser (user, logger) {
    try {
      await prisma.$transaction((tx) => resolvePersonForVerifiedUser(tx, user, { logger }));
    } catch (error) {
      // Concurrent verification requests can race on creating/linking the same user's Person.
      if (error?.code !== 'P2002' && error?.cause?.code !== 'P2002') throw error;
    }
  }

  const auth = betterAuth({
    baseURL,
    secret,
    trustedOrigins: [origin],
    disabledPaths: [
      '/update-user',
      '/admin/update-user',
      '/admin/set-user-password',
      '/sign-up/email',
      '/sign-in/email',
      '/request-password-reset',
      '/reset-password',
      '/change-password',
      '/set-password',
      '/send-verification-email',
      '/verify-email',
    ],
    database: prismaAdapter(prisma, { provider: 'postgresql', transaction: true }),
    emailAndPassword: { enabled: false },
    verification: {
      storeIdentifier: {
        default: 'hashed',
        // The Magic Link plugin already hashes its token before storing it.
        overrides: { 'magic-link:': 'plain' },
      },
    },
    advanced: {
      // Exercise the same browser-origin protections in test and production.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      database: { generateId: 'uuid' },
      ipAddress: { ipAddressHeaders: ['x-auth-client-ip'] },
    },
    user: {
      validateUserInfo ({ user, source }) {
        const profile = source.method === 'magic-link'
          ? { email: user.email, ...(parseRegistrationName(user.name) ?? { firstName: '', lastName: '' }) }
          : user;
        const result = UserRegisterSchema.safeParse(profile);
        if (!result.success) return { error: 'invalid_profile', errorDescription: result.error.issues[0].message };
      },
      additionalFields: {
        firstName: { type: 'string', required: true },
        lastName: { type: 'string', required: true },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/magic-link' || ctx.body?.name === undefined) return;
        if (process.env.SMTP_ENABLED !== 'true') {
          throw new APIError('SERVICE_UNAVAILABLE', { message: 'Email delivery is unavailable.' });
        }
        const parsed = parseRegistrationName(ctx.body.name);
        const result = UserRegisterSchema.safeParse({
          email: ctx.body.email,
          firstName: parsed?.firstName ?? '',
          lastName: parsed?.lastName ?? '',
        });
        if (!result.success) throw new APIError('BAD_REQUEST', { message: result.error.issues[0].message });
        return {
          context: {
            body: {
              ...ctx.body,
              email: result.data.email.toLowerCase(),
              name: `${result.data.firstName} ${result.data.lastName}`,
            },
          },
        };
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/magic-link/verify') return;
        const returned = ctx.context.returned;
        if (!isAPIError(returned) || returned.body?.code !== 'BANNED_USER') return;
        const callback = ctx.query?.errorCallbackURL || ctx.query?.callbackURL;
        if (!callback) return;
        try {
          const url = new URL(callback, baseURL);
          if (url.origin !== origin) return;
          url.searchParams.set('error', 'BANNED_USER');
          return new Response(null, { status: 302, headers: { location: url.toString() } });
        } catch {
          // Ignore malformed callback URLs; let the original error response through.
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // Only the transactional profile route can attach a validated upload.
          async before (user, ctx) {
            if (ctx?.path !== '/magic-link/verify') return { data: { ...user, image: null } };
            const parsed = parseRegistrationName(user.name);
            const firstName = parsed?.firstName ?? '';
            const lastName = parsed?.lastName ?? '';
            return { data: { ...user, firstName, lastName, name: `${firstName} ${lastName}`, image: null } };
          },
          async after (user, ctx) {
            if (ctx?.path !== '/magic-link/verify' || !user?.emailVerified) return;
            await linkVerifiedUser(user, ctx.context.logger);
          },
        },
        update: {
          async before (data, ctx) {
            if (ctx?.path === '/magic-link/verify' && data.emailVerified === true) {
              magicEmailVerifications.add(ctx);
              return;
            }
            if (ctx?.path !== '/admin/set-role') return;
            // The native endpoint authorizes the caller before this update hook runs.
            const assigningAdmin = data.role?.split(',').includes('admin');
            const target = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
            // Compare canonical IDs; PostgreSQL accepts alternate UUID spellings.
            if (!assigningAdmin && target?.id === ctx.context.session.user.id) {
              throw new APIError('BAD_REQUEST', {
                code: 'SELF_DEMOTION_NOT_ALLOWED',
                message: 'You cannot remove your own administrator access. Ask another administrator to make this change.',
              });
            }
            if (!assigningAdmin) return;
            if (!target?.emailVerified) {
              throw new APIError('BAD_REQUEST', {
                code: 'TARGET_EMAIL_NOT_VERIFIED',
                message: 'This user must verify their email before becoming an administrator.',
              });
            }
          },
          async after (user, ctx) {
            if (!ctx || !magicEmailVerifications.has(ctx) || !user?.emailVerified) return;
            magicEmailVerifications.delete(ctx);
            await linkVerifiedUser(user, ctx.context.logger);
          },
        },
      },
    },
    plugins: [magicLink({
      storeToken: 'hashed',
      async sendMagicLink ({ email, token }, ctx) {
        const user = await prisma.user.findUnique({ where: { email } });
        const registration = ctx.body?.name !== undefined ? parseRegistrationName(ctx.body.name) : null;
        if (!user && !registration) return;
        const recipient = user ?? { email, firstName: registration.firstName };
        try {
          await sendEmail(recipient, 'magic-link', appLink(token, ctx.body.callbackURL), ctx.request);
        } catch {
          ctx.context.logger.warn('Magic-link email delivery failed.');
        }
      },
    }), admin({
      roles: {
        user: userAc,
        admin: defaultAc.newRole({
          user: ['get', 'list', 'set-role', 'ban'],
          session: ['list', 'revoke'],
        }),
      },
    }), customSession(async ({ user, session }) => ({
      // Fastify derives request permissions from the canonical role on this same endpoint.
      user: { ...formatUser(user), role: user.role },
      session: { id: session.id, userId: session.userId, expiresAt: session.expiresAt },
    })), ...(authDocsEnabled() ? [openAPI({ disableDefaultReference: true })] : [])],
    rateLimit: { enabled: true, storage: 'database' },
  });
  return auth;
}
