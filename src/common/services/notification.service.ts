import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, cert, App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_PATH } from '../../config/config.service';

export class NotificationService {

    private readonly client: App | undefined;

    constructor() {
        if (FIREBASE_PROJECT_ID && FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY) {
            this.client = initializeApp({
                credential: cert({
                    projectId: FIREBASE_PROJECT_ID,
                    clientEmail: FIREBASE_CLIENT_EMAIL,
                    privateKey: FIREBASE_PRIVATE_KEY,
                })
            });
        } else if (FIREBASE_SERVICE_ACCOUNT_PATH) {
            const serviceAccount = JSON.parse(readFileSync(resolve(FIREBASE_SERVICE_ACCOUNT_PATH), 'utf8'));
            this.client = initializeApp({ credential: cert(serviceAccount) });
        } else {
            console.warn("Firebase is not configured, push notifications are off");
        }
    }

    // A failed push never fails the request that caused it.
    async sendNotifications({ tokens, data }: { tokens: string[], data: { title: string, body: string; }; }) {
        const { client } = this;
        if (!client) return;
        await Promise.allSettled(tokens.map(token => getMessaging(client).send({ token, data })));
    }
}

export const notificationService = new NotificationService();
