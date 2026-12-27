import { createClient } from "redis";
import { EmailEnum } from "../enum";
import { Types } from "mongoose";
import { REDIS_URI } from "../../config/config.service";

type BaseKeyType = { email: string, subject: EmailEnum; };
type UserId = Types.ObjectId | string;

// Errors are not caught here: a revoked token or a used code must never pass because Redis is down.
export class RedisService {
    private connectedOnce = false;
    private readonly client = createClient({
        url: REDIS_URI,
        disableOfflineQueue: true,
        socket: {
            // A wrong address stops the startup. A connection lost later is retried until it is back.
            reconnectStrategy: (retries) => this.connectedOnce && Math.min(retries * 100, 3000)
        }
    });

    constructor() {
        // Without a listener, a lost connection would crash the process.
        this.client.on("error", (error: Error) => console.error(`Redis error: ${error.message}`));
    }

    async connect() {
        await this.client.connect();
        this.connectedOnce = true;
        console.log(`Redis connected successfully ✅`);
    }

    async disconnect() {
        await this.client.close();
    }

    otpKey({ email, subject }: BaseKeyType): string {
        return `OTP::User::${email}::${subject}`;
    }

    otpAttemptsKey(key: BaseKeyType): string {
        return `${this.otpKey(key)}::Attempts`;
    }

    maxTrialOtpKey(key: BaseKeyType): string {
        return `${this.otpKey(key)}::MaxTrial`;
    }

    blockOtpKey(key: BaseKeyType): string {
        return `${this.otpKey(key)}::Block`;
    }

    revokeTokenKey({ userId, jti }: { userId: UserId, jti: string; }): string {
        return `RevokeToken::User::${userId.toString()}::${jti}`;
    }

    async set({ key, value, ttl }: { key: string, value: string, ttl: number; }) {
        await this.client.set(key, value, { EX: ttl });
    }

    // True only for the first caller, even when several arrive together.
    async setIfAbsent({ key, value, ttl }: { key: string, value: string, ttl: number; }): Promise<boolean> {
        return await this.client.set(key, value, { EX: ttl, NX: true }) === "OK";
    }

    async get(key: string): Promise<string | null> {
        return await this.client.get(key);
    }

    async ttl(key: string): Promise<number> {
        return await this.client.ttl(key);
    }

    async increment({ key, ttl }: { key: string, ttl: number; }): Promise<number> {
        const count = await this.client.incr(key);
        if (count === 1) await this.client.expire(key, ttl);
        return count;
    }

    async deleteKey(...keys: string[]) {
        await Promise.all(keys.map(key => this.client.del(key)));
    }

    FCM_key(userId: UserId) {
        return `user:FCM:${userId.toString()}`;
    }

    async addFCM(userId: UserId, FCMToken: string) {
        await this.client.sAdd(this.FCM_key(userId), FCMToken);
    }

    async removeFCM(userId: UserId, FCMToken: string) {
        await this.client.sRem(this.FCM_key(userId), FCMToken);
    }

    async getFCMs(userId: UserId): Promise<string[]> {
        return [...await this.client.sMembers(this.FCM_key(userId))];
    }

    async removeFCMUser(userId: UserId) {
        await this.client.del(this.FCM_key(userId));
    }
}

export const redisService = new RedisService();
