import { DeleteObjectsCommand, GetObjectCommand, GetObjectCommandOutput, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { APPLICATION_NAME, AWS_ACCESS_KEY_ID, AWS_BUCKET_NAME, AWS_EXPIRES_IN, AWS_REGION, AWS_SECRET_ACCESS_KEY } from "../../config/config.service";
import { NotFoundException } from "../exceptions";

const Bucket = AWS_BUCKET_NAME;

export class S3Service {
    private readonly client = new S3Client({
        region: AWS_REGION,
        credentials: {
            accessKeyId: AWS_ACCESS_KEY_ID,
            secretAccessKey: AWS_SECRET_ACCESS_KEY
        }
    });

    private createKey(path: string, name: string): string {
        return `${APPLICATION_NAME}/${path}/${randomUUID()}__${name}`;
    }

    async uploadAsset({ path, file }: { path: string, file: Express.Multer.File; }): Promise<string> {
        const Key = this.createKey(path, file.originalname);
        await this.client.send(new PutObjectCommand({ Bucket, Key, Body: file.buffer, ContentType: file.mimetype }));
        return Key;
    }

    async uploadAssets({ path, files }: { path: string, files: Express.Multer.File[]; }): Promise<string[]> {
        return await Promise.all(files.map(file => this.uploadAsset({ path, file })));
    }

    async createPreSignedUploadLink({ path, ContentType, Originalname }: { path: string, ContentType: string, Originalname: string; }): Promise<{ url: string, Key: string; }> {
        const Key = this.createKey(path, Originalname);
        const command = new PutObjectCommand({ Bucket, Key, ContentType });
        // The type is part of the signature, so the link cannot be used to upload anything else.
        const url = await getSignedUrl(this.client, command, { expiresIn: AWS_EXPIRES_IN, signableHeaders: new Set(["content-type"]) });
        return { url, Key };
    }

    async createPreSignedFetchLink({ Key, fileName }: { Key: string, fileName: string | undefined; }): Promise<string> {
        const command = new GetObjectCommand({
            Bucket,
            Key,
            ResponseContentDisposition: fileName ? `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}` : undefined
        });
        return await getSignedUrl(this.client, command, { expiresIn: AWS_EXPIRES_IN });
    }

    async getAsset({ Key }: { Key: string; }): Promise<GetObjectCommandOutput> {
        try {
            return await this.client.send(new GetObjectCommand({ Bucket, Key }));
        } catch (error) {
            // S3 answers AccessDenied for a missing file when the account may not list the bucket.
            if (["NoSuchKey", "AccessDenied"].includes((error as Error).name)) {
                throw new NotFoundException("Fail to find matching file", error);
            }
            throw error;
        }
    }

    async deleteAssets(Keys: string[]): Promise<void> {
        if (!Keys.length) return;
        await this.client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: Keys.map(Key => ({ Key })) } }));
    }

    async deleteFolderByPrefix(prefix: string): Promise<void> {
        let ContinuationToken: string | undefined;
        do {
            const page = await this.client.send(new ListObjectsV2Command({ Bucket, Prefix: `${APPLICATION_NAME}/${prefix}/`, ContinuationToken }));
            await this.deleteAssets((page.Contents ?? []).map(({ Key }) => Key as string));
            ContinuationToken = page.NextContinuationToken;
        } while (ContinuationToken);
    }
}

export const s3Service = new S3Service();
