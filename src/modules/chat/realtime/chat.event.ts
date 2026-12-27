import { Server } from "socket.io";
import { ZodType } from "zod";
import { IAuthSocket } from "../../../common/types/express.types";
import { ApplicationException } from "../../../common/exceptions";
import { publicUser } from "../../../DB/model";
import { SocketValidation } from "../../../middleware";
import { chatService } from "../chat.service";
import * as validators from "../chat.validation";
import { userRoom } from "../../realtime/rooms";

export class ChatEvent {
    private readonly chatService = chatService;

    // Every event goes through here: an error reaches the sender and never stops the server.
    private on = <T>(socket: IAuthSocket, event: string, schema: ZodType<T>, handler: (data: T) => Promise<void>) => {
        socket.on(event, async (payload: unknown) => {
            try {
                await handler(SocketValidation(schema, payload));
            } catch (error) {
                if (error instanceof ApplicationException) {
                    const { message, statusCode, cause } = error;
                    socket.emit("custom_error", { message, statusCode, cause });
                } else {
                    console.error(error);
                    socket.emit("custom_error", { message: "Internal server error", statusCode: 500 });
                }
            }
        });
    };

    sendMessage = (socket: IAuthSocket, io: Server) => {
        this.on(socket, "sendMessage", validators.sendMessage, async ({ content, sendTo }) => {
            const { user } = socket.data;
            await this.chatService.sendMessage({ content, sendTo }, user);
            io.to(userRoom(user._id)).emit("successMessage", { content, sendTo });
            io.to(userRoom(sendTo)).emit("newMessage", { content, from: publicUser(user) });
        });
    };

    sendGroupMessage = (socket: IAuthSocket, io: Server) => {
        this.on(socket, "sendGroupMessage", validators.sendGroupMessage, async ({ content, groupId }) => {
            const { user } = socket.data;
            const roomId = await this.chatService.sendGroupMessage({ content, groupId }, user);
            io.to(userRoom(user._id)).emit("successMessage", { content, sendTo: groupId });
            socket.to(roomId).emit("newMessage", { content, groupId, from: publicUser(user) });
        });
    };

    join_room = (socket: IAuthSocket) => {
        this.on(socket, "join_room", validators.joinRoom, async ({ roomId }) => {
            await this.chatService.checkRoom(roomId, socket.data.user);
            await socket.join(roomId);
        });
    };

    // ─── Tags ────────────────────────────────────────────────────────────────

    tagMessage = (socket: IAuthSocket, io: Server) => {
        this.on(socket, "tagMessage", validators.tagMessage, async (data) => {
            const { user } = socket.data;
            const { messageId, taggedUserId } = data;
            await this.chatService.tagMessage(data, user);
            io.to(userRoom(user._id)).emit("successTag", { messageId, taggedUserId });
            socket.to(userRoom(taggedUserId)).emit("newTag", { messageId, from: publicUser(user) });
        });
    };

    tagGroupMessage = (socket: IAuthSocket, io: Server) => {
        this.on(socket, "tagGroupMessage", validators.tagGroupMessage, async (data) => {
            const { user } = socket.data;
            const { messageId, taggedUserId, groupId } = data;
            const roomId = await this.chatService.tagGroupMessage(data, user);
            io.to(userRoom(user._id)).emit("successTag", { messageId, taggedUserId });
            socket.to(userRoom(taggedUserId)).emit("newTag", { messageId, groupId, from: publicUser(user) });
            socket.to(roomId).emit("messageTagged", { messageId, taggedUserId });
        });
    };

    // ─── Reactions ───────────────────────────────────────────────────────────

    reactMessage = (socket: IAuthSocket, io: Server) => {
        this.on(socket, "reactMessage", validators.reactMessage, async (data) => {
            const { user } = socket.data;
            const { messageId } = data;
            const receiver = await this.chatService.reactMessage(data, user);
            io.to(userRoom(user._id)).emit("successReact", { messageId });
            if (receiver) io.to(userRoom(receiver)).emit("newReaction", { messageId, from: publicUser(user) });
        });
    };

    reactGroupMessage = (socket: IAuthSocket, io: Server) => {
        this.on(socket, "reactGroupMessage", validators.reactGroupMessage, async (data) => {
            const { user } = socket.data;
            const { messageId } = data;
            const roomId = await this.chatService.reactGroupMessage(data, user);
            io.to(userRoom(user._id)).emit("successReact", { messageId });
            socket.to(roomId).emit("newReaction", { messageId, from: publicUser(user) });
        });
    };
}
export const chatEvent = new ChatEvent();
