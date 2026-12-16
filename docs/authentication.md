# Authentication

Pocket Gardens uses [Better Auth](https://better-auth.com/) `1.7.25` under
`/api/auth`, with Magic Link and Admin plugins. See the
[README](../README.md#authentication-setup) for environment configuration.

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

Better Auth stores roles in `User.role`. The public `isAdmin` boolean indicates
whether those roles include `admin`. Better Auth manages bans through `User.banned`,
`banReason` and `banExpires`, optional credentials through `Account.password`, and
magic links and password recovery through `Verification`.

The official React client owns session observation through `useSession`. Sessions
use cookies; `/api/users/me` supplies the application profile. SSR hydrates public
session/profile fields without exposing session tokens. Account changes and logout
clear account-specific queries. Same-account refreshes keep them.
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

## Deployment and migration

### Better Auth cutover

1. Configure an HTTPS `BASE_URL`, a private `BETTER_AUTH_SECRET` of at least
   32 characters, SMTP, and the actual `TRUSTED_PROXIES` addresses. Confirm that an
   existing administrator can receive email before cutover.
2. Back up the database and rehearse `20261116000000_better_auth` and
   `20261118000000_verify_existing_accounts` on an isolated copy. Deploy the server
   and client together. Startup applies pending migrations without resetting the
   database; earlier migrations remain unchanged.
3. Verify email delivery, existing-admin login, plot submission, invitations,
   registration/verification, password recovery, profile editing, and logout.

The cutover preserves user IDs and garden relationships. It gives users with
`isAdmin = true` the `admin` role and bans users whose `deactivatedAt` was set.
Users sign in again and request fresh reset links because the migration skips
old passwords, tokens and sessions.

The follow-up migration treats pre-Better Auth accounts as verified, so active
existing users remain selectable as carers before their first new login. It
identifies those accounts by the historical `hashedPassword` column, which the old
schema required and new Better Auth signups leave null. Pending new signups remain
unverified, and deactivated accounts remain banned. Verification status does not
sign anyone in; existing users still request and confirm a magic link for access.

### Retiring the legacy User columns

**Deploy the two releases separately.** Startup runs `prisma migrate deploy` before
serving requests. Deploying both commits together could drop columns while older
Prisma clients still select them, even on ordinary profile reads.

1. **Release A (compatibility)** removes the five fields from Prisma only. Deploy
   this build without the drop migration. Leave the database columns in place
   and avoid `prisma db push`. Replace every older web instance and background
   process. Verify existing member and admin sign-in, admin permissions, bans
   and garden access. Keep this image for rollback.
2. **Before Release B**, confirm the Better Auth cutover and verification migrations
   above succeeded. Check that pre-cutover users are verified and pending signups
   remain unverified. Take a database backup, restore it in isolation and rehearse
   the removal and smoke tests there. Stop if any older client still runs.
3. **Release B (removal)** applies `20261216000000_drop_legacy_user_auth_columns`.
   In one transaction it drops the reset token index and five columns from `User`
   (`isAdmin`, `hashedPassword`, `deactivatedAt`, `passwordResetToken` and
   `passwordResetExpiresAt`). Keep both historical migrations intact so a fresh
   database runs the cutover and verification backfill before the drop.
   Verify migration status, magic-link and password login, password recovery,
   admin access, invitations and access to existing gardens.

Release A works with either schema after cutover. After B, roll the application
back to A if needed. Earlier clients that select the removed columns require a
compatible database. Recovering dropped values requires the pre-B backup and a
plan to reconcile later writes. Returning to pre-Better Auth code also requires
a compatible restore because legacy credentials were never kept in sync.
Investigate failed migrations before retrying and never reset a database containing
user or garden data. See [Dokku deployment](dokku.md) for hosting commands.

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
