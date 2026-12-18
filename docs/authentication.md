# Authentication

Pocket Gardens uses [Better Auth](https://better-auth.com/) `1.7.25` under
`/api/auth`, with Magic Link and Admin plugins. See the
[README](../README.md#authentication-setup) for environment configuration.

In development and test, open `/api/reference` and select **Better Auth** in
Scalar to explore the generated authentication API. Its schema describes the
library defaults. Session fields, feature availability, and permissions follow
the application rules below. Production serves only the Pocket Gardens reference.

## Sign-in and registration

- Email links are the default for signup and login; passwords are optional.
  Signup requires first and last names. Password signup requires email verification
  before login; the login screen offers verification resends.
- New accounts receive the `user` role through public and invitation signup,
  using either email links or passwords. Existing accounts keep their roles.
- Existing users sign in with their existing email without registering again.
  Account IDs, roles, bans, profiles, existing Person links, and garden history
  are preserved. Emails are matched case-insensitively. Pre-Better Auth accounts
  are treated as email-verified during migration; new accounts still require
  verification through their normal signup flow.
- When `VITE_FEATURE_REGISTRATION` is not `true`, signup requires a matching,
  unused invitation. Existing accounts can still log in.
- Email links open `/auth/magic-link`, `/auth/verify-email`, `/passwords/reset`,
  or `/invites/:id`. Opening a link does not redeem it: magic links and verification
  require confirmation; password resets require submitting a new password.
  Success and error flows retain safe application destinations.
- **My Account → Sign-in options → Set or reset your password** lets passwordless
  accounts add a password through email recovery. Reset links expire after
  30 minutes, are single-use, and revoke the reset account's sessions when used.
  Other unused reset links remain valid until expiry.
- Profile editing supports names and pictures. Email changes and manual
  administrator password assignment are disabled.

## Sessions and access

Better Auth stores roles in `User.role`. The API profile derives its `isAdmin`
boolean from whether those roles include `admin`. Better Auth manages bans
through `User.banned`, `banReason` and `banExpires`, optional credentials through
`Account.password`, and magic links and password recovery through `Verification`.

Better Auth's `customSession` returns the formatted profile and canonical role
from `GET /api/auth/get-session` with only the session ID, user ID and expiry.
Fastify uses the role to calculate request permissions. SSR hydrates one public
snapshot without the raw role, tokens or connection details. The React client
reads the current profile from `useSession` and refreshes it after self-edits.
Only active accounts (verified and unbanned) appear signed in. The compatibility
endpoint `GET /api/users/me` still returns the public profile or 204.
Logout, account switches and administrator access changes clear private queries.
Ordinary profile refreshes keep them.
Late profile saves and stale snapshots of a successfully logged-out session cannot
restore the previous account. Public authentication screens remain available if
profile loading fails.

Plot submission requires a verified, unbanned user or administrator account,
including existing users without a role change. The [plot API guide](../server/README.md#plot-submission-api)
covers editing permissions and note visibility.

Carer assignment requires an administrator and a verified, unbanned assignee.
Accounts and Person records remain separate. Carer assignment itself only reuses
an account's existing `Person.userId` link and never guesses from names or
contact fields.

## Profile images

`PATCH /api/users/:id` accepts a validated upload filename in `image` or
`null` to remove the avatar. The profile includes its computed `imageUrl`.
Signups cannot assign images. The asset route signs only the file currently
attached to that user under `users/<id>/image/<filename>`.

The migration preserves legacy `picture` filenames when `image` is empty
and drops `picture`. It does not move objects. Before deploying to a database
with avatars, reconcile conflicting or external image values and copy any old
`users/<id>/picture/<filename>` objects to the new prefix. Deploy the API and
client together because the profile field names change.

## Connecting accounts to existing people

Person records (including Airtable-imported volunteers with existing plot
assignments and participation history) connect to platform accounts only after
email ownership is verified (`emailVerified: true`):

- **Explicit person-bound invitations**: Administrators can invite an existing
  unlinked Person from **Admin → People → Person Detail**, storing
  `Invite.personId`. Once the invitee confirms their email (via magic link or
  password verification), the new account links directly to that Person without
  creating a duplicate, backfilling `Person.email` only when it was empty.
  Invitations targeting a Person who has since been linked are rejected.
- **Verified exact email match**: On magic-link confirmation or email
  verification without an explicit `Invite.personId`, the server performs a
  case-insensitive lookup on `Person.email` (`CITEXT`). If exactly one unlinked
  Person matches, the account links to it automatically while preserving all
  imported fields, plot assignments, and maintenance history.
- **New people**: If no existing Person matches, a new app-owned Person record
  is created with `airtableId: null` and linked to the account.
- **Ambiguous or conflicting matches**: If multiple Person records share the
  same email, or the matched Person is already linked to another account, the
  system does not silently link and does not create a duplicate Person; the
  account remains usable and unlinked for safe manual resolution.
- Unverified password signups never claim or create a Person record until email
  verification completes (or the mailbox owner proves ownership with a magic
  link).

Create the first administrator with the [bootstrap script](../README.md#one-time-setup).
For subsequent administrators, invite a user, wait for email verification, then use
**Admin → Users → Edit Profile → Administrator access**. Role changes affect existing
sessions immediately. Unverified accounts cannot be promoted, and administrators
cannot remove their own admin access.
Removing administrator access through the user form returns the account to the
`user` role, retaining plot submission access.

## Registration safeguards

Passwordless signup calls `/api/auth/sign-in/magic-link` with `email` and
`metadata.registration: { firstName, lastName, inviteId? }`. The server validates
registration and invitations when requesting and confirming a link. Account/session
creation and invitation acceptance commit together. Plain login requests cannot
create accounts.

Magic-link login to an existing unverified account proves email ownership and
removes its unverified password and old sessions. The owner can then set a password
through email recovery. Reset and magic-link tokens are hashed before storage.
Origin/CSRF checks, trusted proxy handling, and rate limits remain enabled; logs
exclude usable authentication tokens. Forward `/api/...` unchanged to the backend.

## Deployment

Configure an HTTPS `BASE_URL`, a private `BETTER_AUTH_SECRET` of at least 32
characters, SMTP, and `TRUSTED_PROXIES` before deploying. Deploy the server and
client together; startup runs `prisma migrate deploy` automatically. Back up the
database before schema changes and see [Dokku deployment](dokku.md) for hosting
commands.

## Validation

With Docker available, generate the Prisma client and run:

```sh
npm run prisma:generate -w server
CI=true npm test -w server
npm test -w client
npm run lint:check
npm run build -w client
```

Backend tests use disposable databases/storage and captured test mail. On the host,
`CI=true` avoids assuming the Compose network. The client build covers browser and
SSR output. Test real SMTP delivery separately during deployment.
