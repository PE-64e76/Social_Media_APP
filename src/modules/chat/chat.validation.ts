import { z } from "zod";
import { generalValidationFields, paginationvalidationSchema } from "../../common/validation";

const { id } = generalValidationFields;
const text = generalValidationFields.content.min(1);
const page = paginationvalidationSchema.query.omit({ search: true });

const hasMessage = { error: "Send a text or at least one file" };
const files = generalValidationFields.files.optional();

export const getChat = {
    params: z.object({ userId: id }),
    query: page
};

export const getGroupChat = {
    params: z.object({ groupId: id }),
    query: page
};

export const createGroup = {
    body: z.strictObject({
        group: z.string().trim().min(1).max(100),
        participantsIds: generalValidationFields.idList.refine(ids => ids.length > 0, "Add at least one friend"),
        file: z.any().optional()
    })
};

export const sendAttachments = {
    body: z.strictObject({ sendTo: id, content: text.optional(), files })
        .refine(({ content, files }) => content || files?.length, hasMessage)
};

export const sendGroupAttachments = {
    params: z.object({ groupId: id }),
    body: z.strictObject({ content: text.optional(), files })
        .refine(({ content, files }) => content || files?.length, hasMessage)
};

// Socket events
export const sendMessage = z.strictObject({ content: text, sendTo: id });
export const sendGroupMessage = z.strictObject({ content: text, groupId: id });
export const joinRoom = z.strictObject({ roomId: z.string().min(1).max(100) });
export const tagMessage = z.strictObject({ chatId: id, messageId: id, taggedUserId: id });
export const tagGroupMessage = z.strictObject({ groupId: id, messageId: id, taggedUserId: id });
export const reactMessage = z.strictObject({ chatId: id, messageId: id });
export const reactGroupMessage = z.strictObject({ groupId: id, messageId: id });

export type PageDto = z.infer<typeof page>;
export type CreateGroupDto = z.infer<typeof createGroup.body>;
export type SendAttachmentsDto = z.infer<typeof sendAttachments.body>;
export type SendGroupAttachmentsDto = z.infer<typeof sendGroupAttachments.body>;
