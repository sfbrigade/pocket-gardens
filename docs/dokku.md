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

Deploy the server and client together for each release; see
[authentication](authentication.md#deployment) for auth setup and validation.

### Maintenance photo cleanup

The image includes `app.json`, which schedules maintenance photo cleanup every five minutes in a one-off container. After deploying the edit feature, use `dokku cron:list <app>` to confirm the task was registered. On staging, verify that pending erasures survive an app restart and that `dokku cron:run <app> <cron-id>` drains them once storage is available. The command exits nonzero when any erasures remain pending.

### Temporary photo cleanup before rollout

Before deploying upload-on-selection, run the [bucket setup commands](../server/README.md#configure-a-bucket)
from the release checkout against staging, then production. Use each
environment's storage settings and operator credentials. The web release
does not install lifecycle rules. If the provider lacks prefix expiration,
arrange equivalent scheduled cleanup scoped to `_uploads/` before rollout.

1. Check that the two-day default works for drafts and imports. Ask users to
   finish open drafts before upgrading. The old shared drafts have no account
   identifier, so the new form cannot safely restore them after a refresh.
   Review the dry run, apply the rules and require a successful `--check`
   for each bucket before deploying the client.
2. From the release checkout, run `npm run photos:lifecycle -w server -- --check-missing`
   with the web process credentials. This checks bucket access and the response
   for a missing upload. The previous Dokku image may lack the command. After
   deployment, repeat it with `dokku run <app> npm run photos:lifecycle -w server -- --check-missing`.
3. In staging, select one photo and discard the draft after upload. Save a
   second garden with a different photo. Confirm that saving removes its
   temporary copy and that the permanent garden photo loads.
4. After the storage provider processes expiration, confirm the abandoned
   upload disappears and the saved photo remains available. For versioned
   storage, inspect noncurrent versions after their additional retention
   period. A successful configuration check alone cannot verify deletion.

The existing maintenance cron handles explicit removals from saved updates.
It does not sweep abandoned uploads.
