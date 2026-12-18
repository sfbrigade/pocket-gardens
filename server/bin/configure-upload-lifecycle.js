#!/usr/bin/env node
import '../config.js';
import { createS3Client } from '#lib/s3.js';
import { configureUploadLifecycle } from '#lib/upload-lifecycle.js';

const [mode, ...extra] = process.argv.slice(2);
if (extra.length || !['--dry-run', '--check', '--apply'].includes(mode)) {
  throw new Error('Choose one mode: --dry-run, --check or --apply.');
}
for (const name of ['AWS_S3_BUCKET', 'AWS_S3_REGION', 'AWS_S3_ACCESS_KEY_ID', 'AWS_S3_SECRET_ACCESS_KEY']) {
  if (!process.env[name]) throw new Error(`Missing ${name}`);
}
const client = createS3Client();
try {
  const result = await configureUploadLifecycle(client, process.env.AWS_S3_BUCKET, {
    days: process.env.PHOTO_UPLOAD_RETENTION_DAYS ? Number(process.env.PHOTO_UPLOAD_RETENTION_DAYS) : undefined,
    apply: mode === '--apply',
  });
  console.log(JSON.stringify(result, null, 2));
  if (mode === '--check' && result.changed) process.exitCode = 1;
} finally {
  client.destroy();
}
