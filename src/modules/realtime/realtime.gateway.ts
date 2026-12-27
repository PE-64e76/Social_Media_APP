import { Server as HttpServerType } from "node:http";
import { Server } from "socket.io";
import { Types } from "mongoose";
import { ORIGINS } from "../../config/config.service";
import { TokenService } from "../../common/services";
import { IAuthSocket } from "../../common/types/express.types";
import { chatGateway } from "../chat/realtime";
import { sessionRoom, userRoom } from "./rooms";

export class RealtimeGateway {

    private io: Server | undefined;
    private readonly tokenService = new TokenService();

    private authentication = async (socket: IAuthSocket, next: (error?: Error) => void) => {
        try {
            const credentials = String(socket.handshake.auth.authorization || socket.handshake.headers.authorization || "");
            socket.data = await this.tokenService.decodeToken({ token: credentials.replace(/^Bearer /, "") });
            next();
        } catch (error) {
            next(error as Error);
        }
    };

    initializeIo = (httpServer: HttpServerType) => {
        const io = new Server(httpServer, { cors: { origin: ORIGINS } });
        this.io = io;

        io.use((socket, next) => this.authentication(socket as IAuthSocket, next));

        io.on("connection", (socket: IAuthSocket) => {
            const { user, decoded } = socket.data;
            socket.join([userRoom(user._id), sessionRoom(decoded.jti as string)]);

            // The connection lasts as long as the token that opened it (setTimeout holds 24 days at most).
            const lifetime = (decoded.exp as number) * 1000 - Date.now();
            const expiry = setTimeout(() => socket.disconnect(true), Math.min(lifetime, 2 ** 31 - 1));

            chatGateway.registerEvents(socket, io);

            socket.on("disconnect", () => {
                clearTimeout(expiry);
                const isStillOnline = io.sockets.adapter.rooms.has(userRoom(user._id));
                const friends = (user.friends ?? []) as Types.ObjectId[];
                if (!isStillOnline && friends.length) {
                    io.to(friends.map(friend => userRoom(friend))).emit("offline_user", { userId: user._id });
                }
            });
        });
    };

    emitToUser(userId: Types.ObjectId | string, event: string, data: unknown) {
        this.io?.to(userRoom(userId)).emit(event, data);
    }

    emitToRoom(roomId: string, event: string, data: unknown) {
        this.io?.to(roomId).emit(event, data);
    }

    disconnectUser(userId: Types.ObjectId | string) {
        this.io?.in(userRoom(userId)).disconnectSockets(true);
    }

    disconnectSession(jti: string) {
        this.io?.in(sessionRoom(jti)).disconnectSockets(true);
    }

    async close() {
        await this.io?.close();
    }
}

export const realtimeGateway = new RealtimeGateway();
