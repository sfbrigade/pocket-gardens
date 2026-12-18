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

### Temporary photo cleanup

Upload-on-selection stages photos under `_uploads/` and deletes each object
after its garden save commits; see [temporary photo uploads](../server/README.md#temporary-photo-uploads).
Before rollout, confirm with the bucket administrator that:

1. An S3 lifecycle expiration rule is active for the `_uploads/` prefix (and
   handles noncurrent versions and expired delete markers if the bucket is
   versioned) without affecting `plot_photos/`, `plant_photos/`,
   `maintenance_record_photos/`, or `users/`.
2. The web process IAM credentials include `s3:ListBucket` so `HeadObject` on
   an expired `_uploads/` key returns `404` (`422` photo recovery) rather than
   `403` (`500`).
3. Users finish any open garden drafts before upgrading, as older untagged
   shared drafts cannot be safely restored under the per-account draft key.

The existing maintenance cron handles explicit removals from saved updates.
It does not sweep abandoned uploads.
