# Getting Started with [Fastify-CLI](https://www.npmjs.com/package/fastify-cli)

This project was bootstrapped with Fastify-CLI.

## Available Scripts

In the project directory, you can run:

### `npm run dev`

To start the app in dev mode.\
Open [http://localhost:3000](http://localhost:3000) to view it in the browser.

### `npm start`

Applies pending Prisma migrations, then starts the app in production mode. If migration fails, the server does not start. Restarts check migration history and leave already-applied migrations in place. The deployment build generates Prisma Client before startup.

### `npm run test`

Run the test cases. See the [authentication reference](../docs/authentication.md) for Better Auth setup, the existing-account migration, and disposable test database behavior.

### Airtable → Postgres import

Requires `AIRTABLE_API_KEY` (scope `data.records:read`), `AIRTABLE_BASE_ID`, and `DATABASE_URL`.

When importing Plots, Plants, or Maintenance Records (default), also requires S3 credentials so attachments are downloaded into `_uploads/` and copied to their final S3 keys:

- `AWS_S3_ACCESS_KEY_ID`
- `AWS_S3_SECRET_ACCESS_KEY`
- `AWS_S3_BUCKET`
- `AWS_S3_REGION`
- `AWS_S3_ENDPOINT` (optional; used for MinIO / path-style endpoints)

```bash
npx prisma migrate deploy
npm run airtable:import:dry   # report only (photo estimates work without DATABASE_URL; set it to refine skip counts)
npm run airtable:import       # upsert into Postgres; photos → S3
# Exceptional statuses require reviewed Airtable record ID-to-stage mappings:
npm run airtable:import:dry -- --plot-stage-resolutions=/path/to/resolutions.json
```

Photos live on `PlotPhoto`, `PlantPhoto`, and `MaintenanceRecordPhoto` (many-to-one). Each row stores a filename; public URLs look like `/api/assets/plot_photos/{photoId}/file/{filename}` and are served via `GET /api/assets/*`. Plot API responses expose a single merged `Photos` array (Airtable `Photo` + `Photos`). Re-running import skips parents that already have photo rows. Plot lifecycle preflight runs before any writes in both import modes. Planted maps to active and Not Yet Planted to potential; existing stages are preserved. Other nonblank statuses require explicit per-plot stages, and Residents Declined also records permission as not granted. A dry run without DATABASE_URL validates source data only; provide DATABASE_URL to also check existing stages and permissions.

Plot↔Neighborhood is many-to-many (`PlotNeighborhood`) because some Airtable plots link to multiple neighborhoods.
The API returns the Postgres UUID as the public ID for every plot. Existing Airtable record IDs and older synthetic `pg_…` IDs still resolve. Imports match records by `Plot.airtableId`. New app-created plots leave that column null.

## Plot submission API

`POST /api/plots` requires a verified, unbanned account with the `user` or `admin` role. To test account-free creation locally, explicitly set both `NODE_ENV=development` and `ALLOW_ANONYMOUS_PLOT_SUBMISSION=true` in the server environment. Anonymous creation stays disabled in production even if the flag is set.

Plot creators can edit titles, location descriptions, and permission status, and fill blank public note fields. Contributors can edit public notes they authored. Administrators can edit any plot, including imports without a recorded author, and change its stage. Corrections preserve note authorship.

The editor sends the original value of each changed field in `expectedValues`. A mismatch returns `409`.

`GET /api/plots/capabilities` reports `canCreatePlot` and `canAssignCarers` for the current session. Use these capabilities to display the form entry and enable registered-user selection. Only active administrators can assign carers, including when anonymous development creation is enabled.

Staff can search verified, unbanned registered users by name or email with `GET /api/plots/carers?search=...`. The response contains user IDs, display names, and email addresses, with `X-Next-Offset` pagination. Send selected account IDs in the optional `carerUserIds` array on `POST /api/plots`; duplicate, unknown, unverified, and banned users are rejected. Assignments save in the same transaction as the plot and reuse explicit account-to-volunteer links while preserving imported volunteer identities. Public plot details expose assigned volunteer IDs and display names without contact information.

If a draft contains carers and the current session cannot assign them, the form keeps those selections visible and allows removal. Creation requires removing them or signing in with a staff account. Restoring the draft preserves its submission identity and any previous save attempt.

Creation requires `Location Description` and valid coordinates. `stage` defaults to `potential`; `permissionStatus` defaults to `unknown`. Permission is independent of garden stage. `firstPlanted` uses `YYYY-MM-DD` and can be set for active gardens. See `/api/reference` for the full field contract.

Garden care, additional permission, and environmental notes are public. Only active administrators can write `staffPermissionNotes` or read them through `GET /api/plots/:id/edit`. The [migration](prisma/migrations/20261126000000_plot_notes_and_authorship/migration.sql) renames the legacy `Seth's Notes` column to `gardenCareNote`. Airtable imports use the same destination.

Map responses contain marker information and photos; detail responses add site facts and assigned volunteer display names. Private notes and volunteer contact details are excluded. `stage` replaces the legacy `Status` field, which is rejected on POST/PATCH and omitted from responses. Imported plots may have a null stage.

### Convert existing plot statuses

Back up the target database, including the source statuses, and stop application writers before deployment. The single `20261024000000_plot_submission_fields` migration adds the new fields, converts statuses, and removes `status` in one transaction. Fresh empty databases apply the same migration chain.

From the server workspace:

```sh
npx prisma migrate deploy
npm run prisma:generate
```

The [migration](prisma/migrations/20261024000000_plot_submission_fields/migration.sql) maps Planted to active and Not Yet Planted to potential. It includes the six specific Residents Declined plot IDs chosen as paused, with permission not granted. Blank statuses remain null. Any other nonblank status aborts the entire transaction, preserving the old schema and data; review those records and add explicit resolutions before retrying. Planting history is preserved.

If a failed attempt is recorded, resolve the exceptional records and mark only that rolled-back attempt with `npx prisma migrate resolve --rolled-back 20261024000000_plot_submission_fields` before retrying. Verify migration status, plot reads, and authorized writes before restarting traffic. Restore the database backup and previous application revision together if rollback is needed; raw statuses cannot be reconstructed from stage alone. Keep database exports outside the repository.

The six embedded resolutions apply to existing database rows. For Airtable imports, use `--plot-stage-resolutions=/path/to/resolutions.json` with a JSON object mapping exceptional plot IDs to explicit stages, for example `{"recExample": "paused"}`. Existing canonical stages are preserved; fresh imports containing declined plots need explicit resolutions even for those six IDs. Resolution files must match the fetched batch. Complete imports before the app takes ownership of the data.

Development databases that applied the earlier foundation migrations need their migration history reconciled before using this combined migration.

### Migrate existing photos to S3

If photos were imported earlier as JSON columns, re-fetch attachments from Airtable (CDN links expire), stage them in `_uploads/`, and copy them to their final S3 keys.

```bash
npm run photos:migrate:dry          # report only
npm run photos:migrate              # download + upload + insert photo rows
npm run photos:migrate -- --limit=5 # smoke-test a few records per table
npm run photos:migrate -- --force   # re-upload even if photo rows already exist
```

Same Airtable + S3 env vars as above. `DATABASE_URL` is always required (including `--dry-run`, so skip counts are accurate). S3 is not required for `--dry-run`.

Re-running import or migrate skips parents that already have photo rows. Use `--force` on the migrator to replace them; previous S3 objects for those rows are removed after a successful rewrite or clear.

## Learn More

To learn Fastify, check out the [Fastify documentation](https://fastify.dev/docs/latest/).

### Maintenance updates

Maintenance history is public. Verified, non-banned contributors can submit visits using the same account eligibility as plot submissions. The public history credits regular users as Community contributor and keeps their account IDs private. Active administrators can correct historical visits at any garden stage. Garden stages restrict new visits. Set `ALLOW_ANONYMOUS_MAINTENANCE_WRITES=true` with `NODE_ENV=development` for account-free local testing. The capabilities endpoint supplies today's date on the San Francisco calendar (`America/Los_Angeles`).

Edits require the loaded `version` and a new `mutationId`. Keep that payload unchanged when retrying an uncertain save. Stale/superseded edits return 409 and require review; they never silently overwrite another edit. Imported missing/legacy fields can be preserved by omitting unchanged fields. The client offers no volunteer reassignment and never changes current garden planting inventory or care summaries.

Removing a saved photo through an edit permanently erases it after the edit commits. If storage is unavailable, its row stays pending, hidden from galleries and new signed links. Retry pending rows with:

```sh
npm run maintenance:cleanup-photos --workspace server
```

The command processes pending photos in batches of 100 (including photos whose parent is later soft-deleted), exits nonzero while rows remain pending, and is safe to repeat. Run manually during local development. Dokku schedules the command every five minutes using the repository's `app.json`. For other production hosts, configure the same periodic command before enabling photo removal. No additional queue service is needed. Previously issued signed links can remain usable for up to 15 minutes; maintenance redirects use private/no-store caching. Keep Airtable imports disabled after app cutover so imports cannot overwrite corrections or restore erased evidence.

Deleting an entire maintenance update is different from removing an individual photo: `DELETE /api/maintenance-records/:id` with `{ "version": <loaded version> }` soft-deletes the record and retains its still-attached evidence. Repeating deletion is harmless. Normal reads and new photo links return not-found for deleted records, and original create requests cannot revive them. No restore or permanent-record-erasure endpoint is provided.

## Temporary photo uploads

Selecting a reference photo starts a signed upload to `_uploads/` while the
garden form stays editable. A successful garden save copies the photo to
`plot_photos/` and deletes the temporary object after commit. A same-tab
refresh restores the staged filename for the same account. If the upload was interrupted or its
object has expired, the user can reattach the photo or continue without it.
Retrying a saved submission recovers the original garden even after cleanup.

Set up bucket lifecycle expiration to remove abandoned uploads and failed
post-save cleanups. This also covers existing objects under `_uploads/`,
including plant, maintenance, profile and import staging files. Confirm that
the retention window covers ongoing imports and draft recovery. Permanent
objects under `plot_photos/`, `plant_photos/`, `maintenance_record_photos/`
and `users/` are outside the rules.

### Configure a bucket

Run from the repository root with `AWS_S3_BUCKET`, `AWS_S3_REGION`,
`AWS_S3_ACCESS_KEY_ID`, `AWS_S3_SECRET_ACCESS_KEY` and, for compatible stores,
`AWS_S3_ENDPOINT` set for the target bucket. Use operator credentials that can
read bucket versioning and lifecycle configuration. Only `--apply` needs
permission to change the lifecycle configuration. Keep that permission out
of the web process. Set `PHOTO_UPLOAD_RETENTION_DAYS` to a positive integer
to override the two-day default. Use the same value for all three commands.

```sh
npm run photos:lifecycle -w server -- --dry-run
npm run photos:lifecycle -w server -- --apply
npm run photos:lifecycle -w server -- --check
```

1. Review the bucket, versioning status and proposed rules from `--dry-run`.
   Inspect any overlapping rules in the storage console. Coordinate with
   other bucket administrators to avoid concurrent configuration changes.
2. Use `--apply` to merge the managed rules and read them back. S3 replaces
   the [whole lifecycle configuration](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketLifecycleConfiguration.html)
   on write. The command preserves unrelated rules and the transition size
   default, and skips the write if the managed rules already match.
3. Run `--check` after setup and whenever bucket versioning changes. It exits
   nonzero on configuration drift or a storage error and never writes.

Switch to the **web process credentials** for the read-only recovery check.

```sh
npm run photos:lifecycle -w server -- --check-missing
```

This checks a random missing key under `_uploads/` and confirms that the
bucket itself is accessible. On AWS S3, the web process needs `s3:GetObject`
for uploads and `s3:ListBucket` for [bucket access](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadBucket.html).
Without the latter, [a missing object can return 403](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html).
The server only offers photo reattachment on a missing object. Permission
failures preserve the draft for retry.

Expiration is asynchronous. The two-day setting determines eligibility for
cleanup, so objects can remain available longer. The 15-minute signed URL
lifetime limits the upload request only. With versioning enabled or suspended,
the command also [expires noncurrent versions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html)
after the configured number of days from when they became noncurrent and
removes expired delete markers separately.

### Test with local RustFS

With the Compose server running and the local `app` bucket created, run
`docker compose exec server npm run photos:lifecycle -w server -- --dry-run`.
Use `--apply` and then `--check` on that local bucket to verify the rules.
Compose leaves expiration opt-in so starting development does not delete
existing test uploads.
