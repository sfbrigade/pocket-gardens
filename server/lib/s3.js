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

export function createS3Client (endpoint = process.env.AWS_S3_ENDPOINT) {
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

async function deleteObjects (Prefix) {
  init();
  const response = await client.send(
    new ListObjectsV2Command({
      Bucket: process.env.AWS_S3_BUCKET,
      Prefix,
    })
  );
  if (response.Contents) {
    return client.send(
      new DeleteObjectsCommand({
        Bucket: process.env.AWS_S3_BUCKET,
        Delete: {
          Objects: response.Contents.map((obj) => ({ Key: obj.Key })),
        },
      })
    );
  }
  return Promise.resolve();
}

function getSignedAssetUrl (Key, expiresIn = 60) {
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
    new GetObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key,
    }),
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

export async function readObjectMetadata (storage, Bucket, Key) {
  try {
    return await storage.send(new HeadObjectCommand({ Bucket, Key }));
  } catch (error) {
    const status = error.$metadata?.httpStatusCode;
    const codes = [error.name, error.Code];
    if (codes.some(code => ['NoSuchBucket', 'AccessDenied', 'Forbidden'].includes(code))) throw error;
    if (status === StatusCodes.NOT_FOUND || (status == null && codes.some(code => ['NotFound', 'NoSuchKey'].includes(code)))) return null;
    throw error;
  }
}

function headObject (Key) {
  init();
  return readObjectMetadata(client, process.env.AWS_S3_BUCKET, Key);
}

async function readObjectHeader (Key, IfMatch) {
  init();
  const { Body } = await client.send(new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key, Range: 'bytes=0-15', IfMatch }));
  return Buffer.from(await Body.transformToByteArray());
}

async function objectExists (Key) {
  return !!(await headObject(Key));
}

function putObject (Key, Body, ContentType) {
  init();
  const params = {
    Bucket: process.env.AWS_S3_BUCKET,
    Key,
    Body,
  };
  if (ContentType) {
    params.ContentType = ContentType;
  }
  return client.send(new PutObjectCommand(params));
}

export default {
  copyObject,
  createBucket,
  deleteObject,
  deleteObjects,
  getSignedAssetUrl,
  getSignedUploadUrl,
  objectExists,
  headObject,
  readObjectHeader,
  putObject,
};
