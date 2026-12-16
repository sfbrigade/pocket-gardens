```
$ dokku apps:create <name of app>
$ dokku postgres:create <name of app db>
$ dokku postgres:link <name of app db> <name of app>
$ dokku config:set <name of app> ENV_VAR=VALUE ...
$ dokku git:from-image <name of app> <name of image>
$ dokku letsencrypt:enable <name of app>
```

The web process runs `npm start -w server`, which applies pending Prisma migrations before starting the server. A migration failure stops startup; check the application logs and resolve it before restarting.

For Better Auth, configure `BASE_URL` with the public HTTPS origin, a private
`BETTER_AUTH_SECRET`, and working SMTP before cutover. Set `TRUSTED_PROXIES` to
the actual proxy source IP addresses/CIDRs seen by the container; leave it unset
for direct connections and do not use blanket trust. Fastify passes the trusted
client address to Better Auth for rate limits and session metadata. Forward
`/api/...` unchanged. Email links open the web screens on `BASE_URL`.

Review the [account migration and deployment steps](authentication.md#deployment-and-migration)
before applying the Better Auth migrations. Existing users are treated as verified
and sign in again using an email link, keeping their account IDs and roles. Deploy
the server/client pair together for each release.

### Removing legacy User columns

**Do not deploy both commits at once.** The first new web process applies all
pending migrations while older processes may still be running. For each environment
with automatic deployment, promote the two commits separately.

1. Deploy the **Release A** image without the drop migration. Record its image
   tag for rollback. Use `dokku ps:report <app>` and check running workers, cron
   and one-off containers. Replace or drain every pre-A process and ensure future
   jobs use A. Check member and admin login, permissions and garden access.
2. Run `dokku run <app> sh -c 'cd server && npx prisma migrate status'` against A.
   Confirm the Better Auth and existing-account verification migrations completed.
   Back up PostgreSQL, restore to an isolated database and rehearse B there
   following the [rollout checklist](authentication.md#retiring-the-legacy-user-columns).
3. Deploy **Release B** only after those checks pass. Review startup logs and
   rerun the status command. Test login, recovery, administrator permissions,
   invitations and access to existing gardens.

For an application rollback after B, redeploy the saved A image with
`dokku git:from-image <app> <release-a-image>`. Older builds that read the
dropped fields require the older schema. Only a backup can restore the lost data.

### Maintenance photo cleanup

The image includes `app.json`, which schedules maintenance photo cleanup every five minutes in a one-off container. After deploying the edit feature, use `dokku cron:list <app>` to confirm the task was registered. On staging, verify that pending erasures survive an app restart and that `dokku cron:run <app> <cron-id>` drains them once storage is available. The command exits nonzero when any erasures remain pending.
