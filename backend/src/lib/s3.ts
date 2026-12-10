import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { logger } from './logger.js';

function client(endpoint: string | undefined) {
  return new S3Client({
    region: env.S3_REGION,
    endpoint,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    // Only compute/validate flexible checksums when an operation requires them: keeps
    // compatibility with S3-compatible stores (SeaweedFS, MinIO, R2) that reject the
    // x-amz-checksum-mode parameter on presigned URLs.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials:
      env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
        : undefined, // fall back to the default AWS credential chain (IAM roles) in production
  });
}

/** Used from inside the network (API/worker → object store). */
const internal = client(env.S3_ENDPOINT);
/** Used only to sign URLs that browsers will call; host must be publicly reachable. */
const presigner = client(env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT);

export const storage = {
  async ensureBucket() {
    try {
      await internal.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
    } catch {
      try {
        await internal.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
        logger.info({ bucket: env.S3_BUCKET }, 'created object storage bucket');
      } catch (err) {
        // Non-fatal: the API can serve everything except attachments without storage.
        logger.warn(
          { err },
          'object storage unavailable; attachments will fail until it is reachable',
        );
      }
    }
  },

  async put(key: string, body: Buffer, contentType: string) {
    await internal.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  },

  async getBuffer(key: string): Promise<Buffer> {
    const res = await internal.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  },

  async remove(key: string) {
    await internal.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
  },

  /** Short-lived signed download URL: the bucket itself stays private. */
  signedDownloadUrl(key: string, filename: string, expiresIn = 300) {
    const safeName = encodeURIComponent(filename);
    return getSignedUrl(
      presigner,
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        ResponseContentDisposition: `attachment; filename*=UTF-8''${safeName}`,
      }),
      { expiresIn },
    );
  },
};
