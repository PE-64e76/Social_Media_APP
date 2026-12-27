import { FlattenMaps, HydratedDocument, PopulateOptions, QueryFilter } from "mongoose";
import { IChat } from "../../common/interfaces";
import { BaseRepository } from "./base.repository";
import { ChatModel } from "../model";

export class ChatRepository extends BaseRepository<IChat> {

    constructor() {
        super(ChatModel);
    }

    // Page 1 holds the newest messages.
    // shortcut: messages live inside the chat document (16 MB limit), move them to their own collection when chats get long
    async findOneChat({ filter, populate, page = 1, size = 5 }: {
        filter: QueryFilter<IChat>,
        populate: PopulateOptions[],
        page?: number | undefined,
        size?: number | undefined;
    }): Promise<HydratedDocument<IChat> | FlattenMaps<IChat> | null> {
        const [chat] = await this.aggregate<{ _id: unknown, total: number; }>({
            pipeline: [
                { $match: { ...filter, deletedAt: { $exists: false } } },
                { $limit: 1 },
                { $project: { total: { $size: "$messages" } } }
            ]
        });
        if (!chat) return null;
        const end = Math.max(0, chat.total - (page - 1) * size);
        const start = Math.max(0, end - size);
        return await this.model.findOne(
            { _id: chat._id } as QueryFilter<IChat>,
            { messages: { $slice: end ? [start, end - start] : 0 } }
        ).populate(populate);
    }

}
