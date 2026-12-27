import { HydratedDocument, Types } from "mongoose";
import { ChatRepository, UserRepository } from "../../DB/repository";
import { PUBLIC_USER_FIELDS } from "../../DB/model";
import { IChat, IMessage, IUser } from "../../common/interfaces";
import { toObjectId } from "../../common/utils/objectId";
import { BadRequestException, NotFoundException } from "../../common/exceptions";
import { ChatEnum } from "../../common/enum";
import { s3Service } from "../../common/services";
import { randomUUID } from "node:crypto";
import { CreateGroupDto, PageDto, SendAttachmentsDto, SendGroupAttachmentsDto } from "./chat.validation";

type User = HydratedDocument<IUser>;
type NewMessage = { content?: string | undefined, attachments?: string[]; };

export class ChatService {
    private readonly chatRepository = new ChatRepository();
    private readonly userRepository = new UserRepository();
    private readonly s3Service = s3Service;

    async getChat(participantId: string, { page, size }: PageDto, user: User) {
        const chat = await this.chatRepository.findOneChat({
            filter: {
                participants: { $all: [user._id, toObjectId(participantId)] },
                type: ChatEnum.ovo
            },
            populate: [{ path: 'participants', select: PUBLIC_USER_FIELDS }],
            page,
            size
        });
        if (!chat || participantId === user._id.toString()) {
            throw new NotFoundException("Fail to find matching conversation");
        }
        return chat;
    }

    async getGroupChat(groupId: string, { page, size }: PageDto, user: User) {
        const chat = await this.chatRepository.findOneChat({
            filter: {
                _id: toObjectId(groupId),
                participants: user._id,
                type: ChatEnum.ovm
            },
            populate: [{ path: 'participants', select: PUBLIC_USER_FIELDS }, { path: "messages.createdBy", select: PUBLIC_USER_FIELDS }],
            page,
            size
        });
        if (!chat) {
            throw new NotFoundException("Fail to find matching conversation");
        }
        return chat;
    }

    // ─── Messages ────────────────────────────────────────────────────────────

    private async checkReceiver(sendTo: string, user: User) {
        if (sendTo === user._id.toString()) {
            throw new BadRequestException("You cannot send a message to yourself");
        }
        if (!await this.userRepository.count({ filter: { _id: sendTo } })) {
            throw new NotFoundException("Fail to find matching account");
        }
    }

    private async pushMessage(sendTo: string, message: NewMessage, user: User) {
        const participants = [user._id, toObjectId(sendTo)];
        const update = { $push: { messages: { ...message, createdBy: user._id } as IMessage } };
        const chat = await this.chatRepository.findOneAndUpdate({
            filter: { participants: { $all: participants }, type: ChatEnum.ovo },
            update
        });
        if (chat) return;
        await this.chatRepository.findOneAndUpdate({
            filter: { roomId: participants.map(String).sort().join("_") },
            update: { ...update, $setOnInsert: { participants, type: ChatEnum.ovo, createdBy: user._id } },
            options: { upsert: true }
        });
    }

    private async pushGroupMessage(groupId: string, message: NewMessage, user: User): Promise<string> {
        const chat = await this.chatRepository.findOneAndUpdate({
            filter: { _id: groupId, participants: user._id, type: ChatEnum.ovm },
            update: { $push: { messages: { ...message, createdBy: user._id } as IMessage } }
        });
        if (!chat) {
            throw new NotFoundException("Fail to find matching group");
        }
        return chat.roomId as string;
    }

    async sendMessage({ content, sendTo }: { content: string, sendTo: string; }, user: User): Promise<void> {
        await this.checkReceiver(sendTo, user);
        await this.pushMessage(sendTo, { content }, user);
    }

    async sendGroupMessage({ content, groupId }: { content: string, groupId: string; }, user: User): Promise<string> {
        return await this.pushGroupMessage(groupId, { content }, user);
    }

    async sendMessageWithAttachments({ content, sendTo, files = [] }: SendAttachmentsDto, user: User): Promise<string[]> {
        await this.checkReceiver(sendTo, user);
        const attachments = await this.s3Service.uploadAssets({ files, path: `Chat/attachments/${user._id}` });
        await this.pushMessage(sendTo, { content, attachments }, user);
        return attachments;
    }

    async sendGroupMessageWithAttachments(groupId: string, { content, files = [] }: SendGroupAttachmentsDto, user: User): Promise<{ roomId: string, attachments: string[]; }> {
        if (!await this.chatRepository.count({ filter: { _id: groupId, participants: user._id, type: ChatEnum.ovm } })) {
            throw new NotFoundException("Fail to find matching group");
        }
        const attachments = await this.s3Service.uploadAssets({ files, path: `Chat/attachments/group/${groupId}` });
        return { roomId: await this.pushGroupMessage(groupId, { content, attachments }, user), attachments };
    }

    // ─── Groups ──────────────────────────────────────────────────────────────

    async createGroup({ participantsIds, group }: CreateGroupDto, user: User, file?: Express.Multer.File): Promise<IChat> {
        const friends = await this.userRepository.count({ filter: { _id: { $in: participantsIds }, friends: user._id } });
        if (friends != participantsIds.length) {
            throw new NotFoundException("Fail to find all participants");
        }
        const roomId = randomUUID();
        const group_image = file && await this.s3Service.uploadAsset({ path: `Chat/group/${roomId}`, file });
        const chattingGroup = await this.chatRepository.createOne({
            data: {
                participants: [...participantsIds.map(toObjectId), user._id],
                createdBy: user._id,
                messages: [],
                type: ChatEnum.ovm,
                group,
                roomId,
                ...(group_image ? { group_image } : {})
            }
        });
        return chattingGroup.toJSON();
    }

    async checkRoom(roomId: string, user: User): Promise<void> {
        if (!await this.chatRepository.count({ filter: { roomId, participants: user._id, type: ChatEnum.ovm } })) {
            throw new NotFoundException("Fail to find matching group");
        }
    }

    // ─── Tags ────────────────────────────────────────────────────────────────

    private async tag(type: ChatEnum, chatId: string, messageId: string, taggedUserId: string, user: User) {
        const chat = await this.chatRepository.findOneAndUpdate({
            filter: {
                _id: chatId,
                participants: { $all: [user._id, toObjectId(taggedUserId)] },
                type,
                "messages._id": messageId
            },
            update: { $addToSet: { "messages.$.tags": toObjectId(taggedUserId) } }
        });
        if (!chat) {
            throw new NotFoundException("Fail to find matching message or conversation");
        }
        return chat;
    }

    async tagMessage({ chatId, messageId, taggedUserId }: { chatId: string, messageId: string, taggedUserId: string; }, user: User): Promise<void> {
        await this.tag(ChatEnum.ovo, chatId, messageId, taggedUserId, user);
    }

    async tagGroupMessage({ groupId, messageId, taggedUserId }: { groupId: string, messageId: string, taggedUserId: string; }, user: User): Promise<string> {
        return (await this.tag(ChatEnum.ovm, groupId, messageId, taggedUserId, user)).roomId as string;
    }

    // ─── Reactions ───────────────────────────────────────────────────────────

    private async toggleLike(type: ChatEnum, chatId: string, messageId: string, user: User) {
        const filter = { _id: chatId, participants: user._id, type, "messages._id": messageId };
        const chat = await this.chatRepository.findOne({ filter });
        if (!chat) {
            throw new NotFoundException("Fail to find matching message or conversation");
        }
        const message = chat.messages.find(({ _id }) => _id?.toString() === messageId.toLowerCase());
        const alreadyLiked = (message?.likes as Types.ObjectId[])?.some(id => id.equals(user._id));
        await this.chatRepository.findOneAndUpdate({
            filter,
            update: alreadyLiked
                ? { $pull: { "messages.$.likes": user._id } }
                : { $addToSet: { "messages.$.likes": user._id } }
        });
        return chat;
    }

    // Returns the other participant, who has to be told about it
    async reactMessage({ chatId, messageId }: { chatId: string, messageId: string; }, user: User): Promise<Types.ObjectId | undefined> {
        const chat = await this.toggleLike(ChatEnum.ovo, chatId, messageId, user);
        return (chat.participants as Types.ObjectId[]).find(id => !id.equals(user._id));
    }

    async reactGroupMessage({ groupId, messageId }: { groupId: string, messageId: string; }, user: User): Promise<string> {
        return (await this.toggleLike(ChatEnum.ovm, groupId, messageId, user)).roomId as string;
    }
}
export const chatService = new ChatService();
