import { StatusCodes } from 'http-status-codes';
import {
  S3Client,
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl as getSignedS3Url } from '@aws-sdk/s3-request-presigner';
import { getSignedUrl as getSignedCloudFrontUrl } from '@aws-sdk/cloudfront-signer';
import { uploadUrlSeconds } from './upload-policy.js';

let client;
let signerClient;

function createS3Client (endpoint = process.env.AWS_S3_ENDPOINT) {
  return new S3Client({
    credentials: {
      accessKeyId: process.env.AWS_S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_S3_SECRET_ACCESS_KEY,
    },
    endpoint: endpoint || undefined,
    region: process.env.AWS_S3_REGION,
    forcePathStyle: true,
  });
}

function init () {
  if (!client) {
    client = createS3Client();
    if (process.env.AWS_S3_SIGNER_ENDPOINT) signerClient = createS3Client(process.env.AWS_S3_SIGNER_ENDPOINT);
  }
}

function copyObject (CopySource, Key, CopySourceIfMatch) {
  init();
  return client.send(
    new CopyObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      CopySource,
      CopySourceIfMatch,
      Key,
    })
  );
}

function createBucket (Bucket) {
  init();
  return client.send(
    new CreateBucketCommand({
      Bucket,
    })
  );
}

function deleteObject (Key) {
  init();
  return client.send(
    new DeleteObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key,
    })
  );
}

async function deleteKeys (keys) {
  init();
  const { Errors } = await client.send(new DeleteObjectsCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Delete: { Objects: keys.map(Key => ({ Key })), Quiet: true },
  }));
  if (Errors?.length) throw new Error(`Failed to delete ${Errors.length} storage objects`);
}

async function deleteObjects (Prefix) {
  init();
  const response = await client.send(
    new ListObjectsV2Command({
      Bucket: process.env.AWS_S3_BUCKET,
      Prefix,
    })
  );
  if (response.Contents?.length) await deleteKeys(response.Contents.map(obj => obj.Key));
}

function getSignedAssetUrl (Key, expiresIn = 60, { cacheControl } = {}) {
  init();
  if (process.env.AWS_CLOUDFRONT_DOMAIN) {
    const url = `https://${process.env.AWS_CLOUDFRONT_DOMAIN}/${Key}`;
    const keyPairId = process.env.AWS_CLOUDFRONT_KEYPAIR_ID;
    const privateKey = process.env.AWS_CLOUDFRONT_PRIVATE_KEY.replace(/\\n/g, '\n');
    const dateLessThan = new Date(Date.now() + expiresIn * 1000).toISOString();
    return getSignedCloudFrontUrl({ url, keyPairId, privateKey, dateLessThan });
  }
  return getSignedS3Url(
    signerClient ?? client,
    new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key, ResponseCacheControl: cacheControl }),
    { expiresIn }
  );
}

function getSignedUploadUrl (ContentType, Key, ContentLength) {
  init();
  return getSignedS3Url(
    signerClient ?? client,
    new PutObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      ContentType,
      ContentLength,
      Key,
    }),
    { expiresIn: uploadUrlSeconds, signableHeaders: new Set(['content-type', 'content-length']) }
  );
}

async function headObject (Key) {
  init();
  try {
    return await client.send(
      new HeadObjectCommand({
        Bucket: process.env.AWS_S3_BUCKET,
        Key,
      })
    );
  } catch (error) {
    const status = error.$metadata?.httpStatusCode;
    const codes = [error.name, error.Code];
    if (codes.some(code => ['NoSuchBucket', 'AccessDenied', 'Forbidden'].includes(code))) throw error;
    if (status === StatusCodes.NOT_FOUND || (status == null && codes.some(code => ['NotFound', 'NoSuchKey'].includes(code)))) return null;
    throw error;
  }
}

function readObjectHeader (Key, IfMatch) {
  return getObjectBuffer(Key, { Range: 'bytes=0-15', IfMatch });
}

async function getObjectBuffer (Key, options) {
  init();
  const { Body } = await client.send(new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key, ...options }));
  return Buffer.from(await Body.transformToByteArray());
}

async function objectExists (Key) {
  return !!(await headObject(Key));
}

function putObject (Key, Body, ContentType, CacheControl) {
  init();
  const params = {
    Bucket: process.env.AWS_S3_BUCKET,
    Key,
    Body,
  };
  if (ContentType) {
    params.ContentType = ContentType;
  }
  if (CacheControl) {
    params.CacheControl = CacheControl;
  }
  return client.send(new PutObjectCommand(params));
}

export default {
  copyObject,
  createBucket,
  deleteKeys,
  deleteObject,
  deleteObjects,
  getObjectBuffer,
  getSignedAssetUrl,
  getSignedUploadUrl,
  objectExists,
  headObject,
  readObjectHeader,
  putObject,
};
