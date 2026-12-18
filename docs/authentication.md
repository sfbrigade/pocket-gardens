# Authentication

Pocket Gardens uses stock [Better Auth](https://better-auth.com/) `1.7.25` under
`/api/auth`, with the Magic Link and Admin plugins. See the
[README](../README.md#authentication-setup) for environment configuration.

In development and test, open `/api/reference` and select **Better Auth** in
Scalar to explore the generated authentication API. Its schema describes the
enabled endpoints. Session fields and permissions follow the application rules
below. Production serves only the Pocket Gardens reference.

## Sign-in and registration

- Authentication is **passwordless (email links only)** for both registration
  and login. Passwords and standalone email-verification endpoints are disabled.
- Registration is open at `/register` and requires first name, last name, and
  email. Confirming the emailed link creates a verified account (`role: 'user'`,
  `emailVerified: true`) and signs the user in.
- Existing users sign in at `/login` with their email without registering again.
  Account IDs, roles, bans, profiles, existing Person links, and garden history
  are preserved. Emails are matched case-insensitively.
- Unknown emails submitted on `/login` receive the same generic response without
  sending mail or creating an account.
- Email links open `/auth/magic-link`. Opening a link does not redeem it: users
  confirm explicitly before Better Auth verifies the token. Success and error
  flows retain safe application destinations.
- Profile editing supports names and pictures. Self-service and admin email
  changes are disabled.

## Sessions and access

Better Auth stores roles in `User.role`. The API profile derives its `isAdmin`
boolean from whether those roles include `admin`. Better Auth manages bans
through `User.banned`, `banReason`, and `banExpires`, and single-use magic-link
tokens (hashed before storage) through `Verification`.

Better Auth's `customSession` returns the formatted profile and canonical role
from `GET /api/auth/get-session` with only the session ID, user ID, and expiry.
Fastify uses the role to calculate request permissions. SSR hydrates one public
snapshot without the raw role, tokens, or connection details. The React client
reads the current profile from `useSession` and refreshes it after self-edits.
Only active accounts (verified and unbanned) appear signed in. The compatibility
endpoint `GET /api/users/me` still returns the public profile or 204.
Logout, account switches, and administrator access changes clear private queries.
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

- **Verified exact email match**: On magic-link registration (or magic-link
  promotion of a legacy unverified account), the server performs a
  case-insensitive lookup on `Person.email` (`CITEXT`). If exactly one unlinked
  Person matches, the account links to it automatically while preserving all
  imported fields, plot assignments, and maintenance history.
- **New people**: If no existing Person matches, a new app-owned Person record
  is created with `airtableId: null` and linked to the account.
- **Ambiguous or conflicting matches**: If multiple Person records share the
  same email, or the matched Person is already linked to another account, the
  system does not silently link and does not create a duplicate Person; the
  account remains usable and unlinked for safe manual resolution.

Better Auth saves the verified user before creating a session. New and newly
verified accounts carry an internal `personLinkPending` flag until a successful
sign-in completes the linking transaction. If the database write fails, the
next login retries it. Ambiguous and conflicting matches require manual review
and are never retried automatically.

Create the first administrator with the [bootstrap script](../README.md#one-time-setup).
For subsequent administrators, have the user register and verify via email link,
then promote them in **Admin → Users → Edit Profile → Administrator access**.
Role changes affect existing sessions immediately. Unverified accounts cannot be
promoted, and administrators cannot remove their own admin access. Removing
administrator access returns the account to the `user` role, retaining plot
submission access.

## Registration safeguards

Magic-link registration calls stock `/api/auth/sign-in/magic-link` with `email`
and `name`. The form separates the two single-line name fields with a newline
so compound names survive confirmation. The saved display name uses a space.
Plain `/login` requests omit `name`. The server
never sends mail for unknown login addresses, and `user.validateUserInfo` rejects
account creation for any token lacking a valid registration name.

Magic-link login to a legacy unverified account proves email ownership and
revokes any unproven credentials and sessions before linking their Person record.
Magic-link tokens are hashed before storage. Origin/CSRF checks, trusted proxy
handling, and database rate limits remain enabled; logs exclude usable
authentication tokens. Forward `/api/...` unchanged to the backend.

## Deployment

Configure an HTTPS `BASE_URL`, a private `BETTER_AUTH_SECRET` of at least 32
characters, SMTP, and `TRUSTED_PROXIES` before deploying. Deploy the server and
client together; startup runs `prisma migrate deploy` automatically.

Existing users who previously signed in with passwords can immediately sign in
via magic link using the same email address. The migration deletes password
credentials, invitations, and pending magic-link registrations. Existing login
links remain valid until expiry. The updated server disables password reset
and standalone email verification. Back up the database before schema changes and
see [Dokku deployment](dokku.md) for hosting commands.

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
