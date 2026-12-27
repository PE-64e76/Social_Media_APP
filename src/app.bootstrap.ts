import express, { type Express, type Request, type Response } from "express";
import type { Server } from "node:http";
import { pipeline } from "node:stream/promises";
import cors from "cors";
import helmet from "helmet";
import { GraphQLError } from "graphql";
import { createHandler } from "graphql-http/lib/use/express";
import { authRouter, postRouter, chatRouter, realtimeGateway, schema, userRouter, adminRouter, notificationRouter, storyRouter } from "./modules";
import { authentication, globalErrorHandler, limiter } from "./middleware";
import { connectDB } from "./DB/connection.db";
import { APPLICATION_NAME, checkConfig, ORIGINS, PORT } from "./config/config.service";
import { redisService, s3Service } from "./common/services";
import { successResponse } from "./common/response";
import { ApplicationException, NotFoundException } from "./common/exceptions";

// Only files this application uploaded can be reached, not everything in the bucket.
const assetKey = (req: Request): string => {
    const Key = (req.params as unknown as { path: string[]; }).path.join("/");
    if (!Key.startsWith(`${APPLICATION_NAME}/`)) {
        throw new NotFoundException("Fail to find matching file");
    }
    return Key;
};

const downloadName = (req: Request, Key: string): string | undefined => {
    if (req.query.download !== "true") return undefined;
    return typeof req.query.fileName === "string" && req.query.fileName ? req.query.fileName : Key.split("/").pop();
};

const formatGraphQLError = (error: Error | Readonly<GraphQLError>) => {
    const original = error instanceof GraphQLError ? error.originalError : error;
    if (!original || original instanceof ApplicationException || original instanceof GraphQLError) return error;
    console.error(original);
    return new GraphQLError("Internal server error");
};

export const createApp = (): Express => {
    const app = express();

    // One reverse proxy (Nginx / hosting platform) in front, so req.ip is the real client.
    app.set("trust proxy", 1);

    app.use(cors({ origin: ORIGINS }), helmet(), express.json());

    app.all("/graphql", authentication(), createHandler({
        schema,
        context: (req) => ({ user: req.raw.user, decoded: req.raw.decoded }),
        formatError: formatGraphQLError
    }));

    app.get("/", (req: Request, res: Response) => {
        res.status(200).json({ message: "Landing Page" });
    });

    // App routing
    app.use("/auth", limiter(30), authRouter);
    app.use("/user", userRouter);
    app.use("/post", postRouter);
    app.use("/chat", chatRouter);
    app.use("/admin", adminRouter);
    app.use("/notification", notificationRouter);
    app.use("/story", storyRouter);

    // Public on purpose: an <img> tag cannot send a token. The random id in every key keeps links unguessable.
    app.get("/uploads/*path", async (req: Request, res: Response) => {
        const Key = assetKey(req);
        const { Body, ContentType } = await s3Service.getAsset({ Key });
        const name = downloadName(req, Key);
        if (name) res.attachment(name);
        res.setHeader("Content-Type", ContentType || "application/octet-stream");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        await pipeline(Body as NodeJS.ReadableStream, res);
    });

    app.get("/pre-signed/*path", authentication(), async (req: Request, res: Response) => {
        const Key = assetKey(req);
        const url = await s3Service.createPreSignedFetchLink({ Key, fileName: downloadName(req, Key) });
        successResponse({ res, data: { url } });
    });

    // Invalid routing
    app.use((req: Request, res: Response) => {
        res.status(404).json({ message: "Invalid application Routing" });
    });

    app.use(globalErrorHandler);
    return app;
};

export const startServer = (port: number): Promise<Server> => new Promise((resolve, reject) => {
    const httpServer = createApp().listen(port, (error?: Error) => error ? reject(error) : resolve(httpServer));
    realtimeGateway.initializeIo(httpServer);
});

export const bootstrap = async (): Promise<void> => {
    checkConfig();
    await connectDB();
    await redisService.connect();
    await startServer(PORT);
    console.log(`Server is running on port ${PORT} 🚀`);
};
