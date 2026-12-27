import { config } from "dotenv";
import { resolve } from "node:path";

export const NODE_ENV = process.env.NODE_ENV || "development";
config({ path: resolve(`.env.${NODE_ENV}`), quiet: true });

export const PORT = Number(process.env.PORT || 3000);
export const DB_URI = process.env.DB_URI as string;
export const REDIS_URI = process.env.REDIS_URI as string;
// Accepts a,b and also "a", "b"
export const ORIGINS = (process.env.ORIGINS ?? "").split(/[\s,"']+/).filter(Boolean);

export const APPLICATION_NAME = process.env.APPLICATION_NAME as string;
export const APP_EMAIL_PASSWORD = process.env.APP_EMAIL_PASSWORD as string;
export const APP_EMAIL = process.env.APP_EMAIL as string;

export const TWITTER_LINK = process.env.TWITTER_LINK as string;
export const FACEBOOK_LINK = process.env.FACEBOOK_LINK as string;
export const INSTAGRAM_LINK = process.env.INSTAGRAM_LINK as string;

export const SALT_ROUND = Number(process.env.SALT_ROUND || 10);
export const ENC_SECRET_KEY = Buffer.from(process.env.ENC_SECRET_KEY || "");

export const USER_ACCESS_TOKEN_SECRET_KEY = process.env.USER_ACCESS_TOKEN_SECRET_KEY as string;
export const USER_REFRESH_TOKEN_SECRET_KEY = process.env.USER_REFRESH_TOKEN_SECRET_KEY as string;

export const SYSTEM_ACCESS_TOKEN_SECRET_KEY = process.env.SYSTEM_ACCESS_TOKEN_SECRET_KEY as string;
export const SYSTEM_REFRESH_TOKEN_SECRET_KEY = process.env.SYSTEM_REFRESH_TOKEN_SECRET_KEY as string;

export const REFRESH_TOKEN_EXPIRES_IN = Number(process.env.REFRESH_TOKEN_EXPIRES_IN || 86400);
export const ACCESS_TOKEN_EXPIRES_IN = Number(process.env.ACCESS_TOKEN_EXPIRES_IN || 3600);
export const GOOGLE_IDS = (process.env.GOOGLE_IDS ?? "").split(",").map(id => id.trim()).filter(Boolean);

export const AWS_REGION = process.env.AWS_REGION as string;
export const AWS_BUCKET_NAME = process.env.AWS_BUCKET_NAME as string;
export const AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID as string;
export const AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY as string;
export const AWS_EXPIRES_IN = Number(process.env.AWS_EXPIRES_IN || 120);

// Optional. Push notifications are off unless the three values, or the path of a service account file, are set.
export const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
export const FIREBASE_CLIENT_EMAIL = process.env.FIREBASE_CLIENT_EMAIL;
export const FIREBASE_PRIVATE_KEY = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
export const FIREBASE_SERVICE_ACCOUNT_PATH = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

export const checkConfig = () => {
    const required = ["DB_URI", "REDIS_URI", "ORIGINS", "APPLICATION_NAME", "APP_EMAIL", "APP_EMAIL_PASSWORD", "ENC_SECRET_KEY",
        "USER_ACCESS_TOKEN_SECRET_KEY", "USER_REFRESH_TOKEN_SECRET_KEY", "SYSTEM_ACCESS_TOKEN_SECRET_KEY", "SYSTEM_REFRESH_TOKEN_SECRET_KEY",
        "AWS_REGION", "AWS_BUCKET_NAME", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) {
        throw new Error(`Missing environment variables: ${missing.join(", ")}`);
    }
    if (ENC_SECRET_KEY.length !== 32) {
        throw new Error("ENC_SECRET_KEY must be exactly 32 bytes");
    }
    if (![ACCESS_TOKEN_EXPIRES_IN, REFRESH_TOKEN_EXPIRES_IN, SALT_ROUND, AWS_EXPIRES_IN].every(value => Number.isInteger(value) && value > 0)) {
        throw new Error("ACCESS_TOKEN_EXPIRES_IN, REFRESH_TOKEN_EXPIRES_IN, SALT_ROUND and AWS_EXPIRES_IN must be whole numbers above 0");
    }
};
