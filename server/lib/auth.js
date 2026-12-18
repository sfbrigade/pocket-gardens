import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { admin, customSession, magicLink, openAPI, testUtils } from 'better-auth/plugins';
import { defaultAc, userAc } from 'better-auth/plugins/admin/access';
import { parseAirtablePersonName } from '#lib/airtable-schema.js';
import { authDocsEnabled } from '#lib/auth-docs.js';
import { formatUser, UserRegisterSchema } from '#models/user.js';
import mailer from '#lib/mailer.js';
import { resolvePersonForVerifiedUser } from '#lib/person-account-linking.js';

function registrationProfile ({ name, email }) {
  // Better Auth retains only one name. A line break separates the form's two
  // single-line fields without losing spaces inside either name.
  const split = typeof name === 'string' ? name.indexOf('\n') : -1;
  const fields = split < 0 ? { name } : { firstName: name.slice(0, split), lastName: name.slice(split + 1) };
  return { email, ...parseAirtablePersonName(fields) };
}

export function createAuth (prisma, { baseURL = process.env.BASE_URL, secret = process.env.BETTER_AUTH_SECRET } = {}) {
  if (!secret || secret.length < 32 || secret.startsWith('replace-with-')) {
    throw new Error('Set BETTER_AUTH_SECRET to a private random value of at least 32 characters.');
  }
  if (process.env.NODE_ENV === 'production' && new URL(baseURL).protocol !== 'https:') {
    throw new Error('Authentication origins must use HTTPS in production.');
  }
  const origin = new URL(baseURL).origin;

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

  return betterAuth({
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
      '/reset-password/:token',
      '/verify-password',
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
        const result = UserRegisterSchema.safeParse(source.method === 'magic-link' ? registrationProfile(user) : user);
        if (!result.success) return { error: 'invalid_profile', errorDescription: result.error.issues[0].message };
      },
      additionalFields: {
        firstName: { type: 'string', required: true },
        lastName: { type: 'string', required: true },
        personLinkPending: { type: 'boolean', required: false, input: false, returned: false },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // disabledPaths filters the schema template but matches literal URLs at runtime.
        if (ctx.path === '/reset-password/:token') throw new APIError('NOT_FOUND');
        if (ctx.path !== '/sign-in/magic-link' || ctx.body?.name === undefined) return;
        if (process.env.SMTP_ENABLED !== 'true') {
          throw new APIError('SERVICE_UNAVAILABLE', { message: 'Email delivery is unavailable.' });
        }
        const result = UserRegisterSchema.safeParse(registrationProfile(ctx.body));
        if (!result.success) throw new APIError('BAD_REQUEST', { message: result.error.issues[0].message });
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/magic-link/verify') return;
        const { newSession, returned, logger } = ctx.context;
        const user = newSession?.user;
        if (user?.personLinkPending) {
          // A failed session (including a ban) must never claim a volunteer record.
          try {
            await prisma.$transaction(tx => resolvePersonForVerifiedUser(tx, user.id, logger));
          } catch (error) {
            logger.error('Person linking failed. Will retry on next login.', { userId: user.id, code: error?.code });
          }
          return;
        }
        if (!isAPIError(returned) || returned.body?.code !== 'BANNED_USER') return;
        const callback = ctx.query?.errorCallbackURL || ctx.query?.callbackURL;
        if (!callback) return;
        try {
          const url = new URL(callback, baseURL);
          if (url.origin !== origin) return;
          url.searchParams.set('error', 'BANNED_USER');
          // Throwing ctx.redirect would keep the failed session's 403 status,
          // and Response.redirect returns immutable headers that toResponse cannot merge.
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
            if (ctx?.path !== '/magic-link/verify') return { data: { image: null } };
            const { firstName, lastName } = registrationProfile(user);
            return { data: { firstName, lastName, name: `${firstName} ${lastName}`, image: null, personLinkPending: true } };
          },
        },
        update: {
          async before (data, ctx) {
            if (ctx?.path === '/magic-link/verify' && data.emailVerified === true) {
              return { data: { personLinkPending: true } };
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
        },
      },
    },
    plugins: [magicLink({
      storeToken: 'hashed',
      async sendMagicLink ({ email, token }, ctx) {
        const user = await prisma.user.findUnique({ where: { email }, select: { email: true, firstName: true } });
        if (!user && !ctx.body.name) return;
        const { firstName } = user ?? registrationProfile(ctx.body);
        const warn = () => ctx.context.logger.warn('Authentication email delivery failed.');
        if (process.env.SMTP_ENABLED !== 'true') return warn();
        const delivery = mailer.send({
          message: { to: user?.email ?? email },
          template: 'magic-link',
          locals: { firstName, url: appLink(token, ctx.body.callbackURL) },
        }).catch(warn);
        // Waiting on SMTP in public requests would reveal which addresses have accounts.
        if (!ctx.request) await delivery;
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
    })),
    ...(authDocsEnabled() ? [openAPI({ disableDefaultReference: true })] : []),
    ...(process.env.NODE_ENV === 'test' ? [testUtils()] : [])],
    rateLimit: { enabled: true, storage: 'database' },
  });
}
