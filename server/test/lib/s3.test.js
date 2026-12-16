import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import s3 from '#lib/s3.js';

test('CloudFront asset URLs expire after the requested number of seconds', (t) => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = {
    ...env,
    AWS_S3_REGION: 'us-west-2',
    AWS_CLOUDFRONT_DOMAIN: 'cdn.example.com',
    AWS_CLOUDFRONT_KEYPAIR_ID: 'test-key',
    AWS_CLOUDFRONT_PRIVATE_KEY: privateKey,
  };
  const now = Date.parse('2026-12-31T23:59:00Z');
  t.mock.method(Date, 'now', () => now);
  const url = new URL(s3.getSignedAssetUrl('photo.jpg', 900));
  assert.equal(url.hostname, 'cdn.example.com');
  assert.equal(Number(url.searchParams.get('Expires')), now / 1000 + 900);
  assert.ok(url.searchParams.get('Signature'));
});
