import { getCurrentAdapter, runWithTransaction } from '@better-auth/core/context';
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { magicLink } from 'better-auth/plugins';
import User from '#models/user.js';
import { adapterStore, resolvePersonForVerifiedUser } from '#lib/person-account-linking.js';

export function magicRegistrationProfile (user, source, ctx) {
  if (source.method !== 'magic-link') return user;
  return { ...user, ...ctx.context.magicRegistration };
}

// Extend the native plugin's admission rules and verification fields. Better Auth
// still generates, expires and consumes tokens and creates users and sessions.
export function registrationMagicLink ({ sendMagicLink }) {
  async function admit (registration, ctx) {
    if (!registration.inviteId && process.env.VITE_FEATURE_REGISTRATION !== 'true') {
      throw new APIError('FORBIDDEN', { code: 'REGISTRATION_CLOSED', message: 'A valid invitation is required.' });
    }
    if (!registration.inviteId) return;
    const adapter = await getCurrentAdapter(ctx.context.adapter);
    const invite = await adapter.findOne({ model: 'invite', where: inviteWhere(registration) });
    if (!invite) throw invalidInvite();
    if (invite.personId) {
      const target = await adapter.findOne({ model: 'person', where: [{ field: 'id', value: invite.personId }] });
      if (!target || target.userId !== null) throw invalidInvite();
    }
  }

  function inviteWhere ({ inviteId, email }) {
    return [
      { field: 'id', value: inviteId },
      { field: 'email', value: email },
      { field: 'acceptedAt', value: null },
      { field: 'revokedAt', value: null },
    ];
  }

  function invalidInvite () {
    return new APIError('BAD_REQUEST', { code: 'INVALID_INVITATION', message: 'Invitation is invalid or no longer available.' });
  }

  const plugin = magicLink({
    // New accounts are admitted only with validated registration data stored
    // alongside their token; a plain login request cannot create an account.
    storeToken: 'hashed',
    sendMagicLink,
  });
  plugin.schema = {
    verification: {
      fields: {
        registration: { type: 'json', required: false, input: false, returned: false },
      },
    },
  };
  plugin.hooks = {
    before: [{
      matcher: ctx => ctx.path === '/sign-in/magic-link' && ctx.body?.metadata?.registration !== undefined,
      handler: createAuthMiddleware(async (ctx) => {
        if (process.env.SMTP_ENABLED !== 'true') {
          throw new APIError('SERVICE_UNAVAILABLE', { message: 'Email delivery is unavailable.' });
        }
        const result = User.RegisterSchema.safeParse({ ...ctx.body.metadata.registration, email: ctx.body.email });
        if (!result.success) throw new APIError('BAD_REQUEST', { message: result.error.issues[0].message });
        const registration = { ...result.data, email: result.data.email.toLowerCase() };
        await admit(registration, ctx);
        return {
          context: {
            body: { ...ctx.body, email: registration.email, name: `${registration.firstName} ${registration.lastName}` },
            context: { magicRegistration: registration },
          }
        };
      }),
    }],
  };
  plugin.init = () => ({
    options: {
      databaseHooks: {
        verification: {
          create: {
            before (data, ctx) {
              if (ctx?.path !== '/sign-in/magic-link' || !ctx.context.magicRegistration) return;
              return { data: { registration: ctx.context.magicRegistration } };
            }
          },
          delete: {
            async before (data, ctx) {
              if (ctx?.path !== '/magic-link/verify' || data.expiresAt <= new Date()) return;
              // Native token consumption supplies the stored profile. No second
              // token lookup or knowledge of Better Auth's identifiers is needed.
              if (!data.registration) return;
              const { email } = JSON.parse(data.value);
              const result = User.RegisterSchema.safeParse(data.registration);
              if (!result.success || result.data.email !== email) throw invalidInvite();
              ctx.context.magicRegistration = result.data;
              await admit(result.data, ctx);
            }
          }
        },
        user: {
          create: {
            before (user, ctx) {
              if (ctx?.path !== '/magic-link/verify') return;
              const { firstName, lastName } = ctx.context.magicRegistration;
              ctx.context.magicRegistrationCreated = true;
              return { data: { firstName, lastName, name: `${firstName} ${lastName}` } };
            }
          },
          update: {
            before (data, ctx) {
              if (ctx?.path !== '/magic-link/verify' || data.emailVerified !== true) return;
              ctx.context.magicEmailVerified = true;
            }
          }
        },
      }
    }
  });

  const verify = plugin.endpoints.magicLinkVerify;
  plugin.endpoints.magicLinkVerify = createAuthEndpoint(verify.path, verify.options, async (ctx) => {
    function verificationError (error) {
      const callback = ctx.query.errorCallbackURL || ctx.query.callbackURL;
      // Native origin-check middleware validates these callbacks before this
      // handler runs. Extend its error redirects to admission/session failures,
      // only after the transaction has committed or rolled back as appropriate.
      if (callback && isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
        const url = new URL(callback, ctx.context.baseURL);
        url.searchParams.set('error', error.body?.code || 'VERIFICATION_FAILED');
        throw ctx.redirect(url.toString());
      }
      throw error;
    }

    let outcome;
    try {
      // Commit account creation, session creation and invitation acceptance
      // together. A revoked or concurrently claimed invite rolls all three back.
      outcome = await runWithTransaction(ctx.context.adapter, async () => {
        let result;
        try {
          result = await verify({ ...ctx, asResponse: false, returnHeaders: true });
        } catch (error) {
          // Native login failures still consume their token. Commit those
          // outcomes (including browser redirects) before returning the error.
          // Failed new-account provisioning must roll back the account as well.
          if (!isAPIError(error) || (ctx.context.magicRegistrationCreated && !ctx.context.newSession)) throw error;
          result = { error };
        }
        const registration = ctx.context.magicRegistration;
        if (ctx.context.newSession?.user) {
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          const verifiedUser = ctx.context.newSession.user;
          let invitePersonId = null;
          if (registration?.inviteId && ctx.context.magicRegistrationCreated) {
            const invite = await adapter.update({
              model: 'invite',
              where: inviteWhere(registration),
              update: { acceptedAt: new Date(), acceptedById: verifiedUser.id },
            });
            if (!invite) throw invalidInvite();
            invitePersonId = invite.personId ?? null;
          }
          if (ctx.context.magicRegistrationCreated || ctx.context.magicEmailVerified) {
            const linking = await resolvePersonForVerifiedUser(adapterStore(adapter), verifiedUser, {
              invitePersonId,
              logger: ctx.context.logger,
            });
            if (invitePersonId && linking.outcome === 'conflict') throw invalidInvite();
          }
        }
        return result;
      });
    } catch (error) {
      ctx.context.newSession = null;
      verificationError(error);
    }
    if (outcome.error) verificationError(outcome.error);
    outcome.headers.forEach((value, key) => ctx.responseHeaders.append(key, value));
    return ctx.json(outcome.response);
  });
  return plugin;
}
