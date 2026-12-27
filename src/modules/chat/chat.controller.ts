
import { Request, Response, Router } from 'express';
import { authentication, validation } from '../../middleware';
import { successResponse } from '../../common/response';
import { chatService } from './chat.service';
import * as validators from './chat.validation';
import { publicUser } from '../../DB/model';
import { realtimeGateway } from '../realtime';
import { cloudFileUpload, fileFieldValidation } from '../../common/utils/multer';

const router = Router({ mergeParams: true });

router.get(
    "/",
    authentication(),
    validation(validators.getChat),
    async (req: Request, res: Response) => {
        const chat = await chatService.getChat(req.params.userId as string, req.query as validators.PageDto, req.user);
        return successResponse({ res, data: { chat } });
    }
);

router.get(
    "/group/:groupId",
    authentication(),
    validation(validators.getGroupChat),
    async (req: Request, res: Response) => {
        const chat = await chatService.getGroupChat(req.params.groupId as string, req.query as validators.PageDto, req.user);
        return successResponse({ res, data: { chat } });
    }
);

router.post(
    "/group",
    authentication(),
    cloudFileUpload({ validation: fileFieldValidation.image }).single("attachment"),
    validation(validators.createGroup),
    async (req: Request, res: Response) => {
        const chat = await chatService.createGroup(req.body, req.user, req.file);
        return successResponse({ res, data: { chat } });
    }
);

// ─── Attachments ─────────────────────────────────────────────────────────────

router.post(
    "/attachments",
    authentication(),
    cloudFileUpload({ validation: fileFieldValidation.attachment, maxSize: 10 }).array("attachments", 5),
    validation(validators.sendAttachments),
    async (req: Request, res: Response) => {
        const { content, sendTo } = req.body as validators.SendAttachmentsDto;
        const attachments = await chatService.sendMessageWithAttachments(req.body, req.user);
        realtimeGateway.emitToUser(sendTo, "newMessage", { content, attachments, from: publicUser(req.user) });
        return successResponse({ res, data: { message: "Attachments sent successfully" } });
    }
);

router.post(
    "/group/:groupId/attachments",
    authentication(),
    cloudFileUpload({ validation: fileFieldValidation.attachment, maxSize: 10 }).array("attachments", 5),
    validation(validators.sendGroupAttachments),
    async (req: Request, res: Response) => {
        const groupId = req.params.groupId as string;
        const { content } = req.body as validators.SendGroupAttachmentsDto;
        const { roomId, attachments } = await chatService.sendGroupMessageWithAttachments(groupId, req.body, req.user);
        realtimeGateway.emitToRoom(roomId, "newMessage", { content, attachments, groupId, from: publicUser(req.user) });
        return successResponse({ res, data: { message: "Attachments sent successfully" } });
    }
);

export default router;
