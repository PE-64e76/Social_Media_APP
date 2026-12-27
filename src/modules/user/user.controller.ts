import { NextFunction, Request, Response, Router } from "express";
import { successResponse } from "../../common/response";
import userService from "./user.service";
import { authentication, authorization, validation } from "../../middleware";
import { endpoint } from "./user.authorization";
import { TokenTypeEnum } from "../../common/enum";
import * as validators from "./user.validation";
import { cloudFileUpload, fileFieldValidation } from "../../common/utils/multer";
import { DeleteProfileQueryDto, RestoreUserParamsDto, UpdateProfileBodyDto } from "./user.dto";
import { chatRouter } from "../chat";

const router = Router();

router.use("/:userId/chat", chatRouter);

router.patch("/profile-image",
    authentication(),
    validation(validators.profileImage),
    async (req: Request, res: Response, next: NextFunction) => {
        const data = await userService.profileImage(req.body, req.user);
        return successResponse({ res, data });
    });

router.patch("/profile-cover-images",
    authentication(),
    cloudFileUpload({ validation: fileFieldValidation.image }).array("attachments", 2),
    async (req: Request, res: Response, next: NextFunction) => {
        const data = await userService.profileCoverImages(req.files as Express.Multer.File[], req.user);
        return successResponse({ res, data });
    });

router.patch("/profile",
    authentication(),
    validation(validators.updateProfile),
    async (req: Request, res: Response, next: NextFunction) => {
        const data = await userService.updateProfile(req.body as UpdateProfileBodyDto, req.user);
        return successResponse({ res, data });
    });

router.get("/dashboard",
    authentication(),
    async (req: Request, res: Response, next: NextFunction) => {
        const data = await userService.dashboard(req.user);
        return successResponse({ res, data });
    });

router.get("/",
    authentication(),
    authorization(endpoint.profile),
    async (req: Request, res: Response, next: NextFunction) => {
        const data = await userService.profile(req.user);
        return successResponse({ res, data });
    });

router.post(
    "/logout",
    authentication(),
    validation(validators.logout),
    async (req: Request, res: Response, next: NextFunction) => {
        const status = await userService.logout(req.body, req.user, req.decoded);
        return successResponse({ res, status });
    });


router.post(
    "/rotate-token",
    authentication(TokenTypeEnum.REFRESH),
    async (req: Request, res: Response) => {
        const credentials = await userService.rotateToken(req.user, req.decoded, `${req.protocol}://${req.host}`);
        return successResponse({ res, status: 201, data: { ...credentials } });
    });

router.patch(
    "/password",
    authentication(),
    validation(validators.updatePassword),
    async (req: Request, res: Response, next: NextFunction) => {
        const credentials = await userService.updatePassword(req.body, req.user, `${req.protocol}://${req.host}`);
        return successResponse({ res, data: { ...credentials } });
    });


router.delete("/",
    authentication(),
    validation(validators.deleteProfile),
    async (req: Request, res: Response, next: NextFunction) => {
        const { force } = req.query as unknown as DeleteProfileQueryDto;
        const data = await userService.deleteProfile(req.user, Boolean(force));
        return successResponse({ res, data });
    });

// Sends a friend request, or accepts the one this user has sent
router.post(
    "/:userId/friend",
    authentication(),
    validation(validators.friend),
    async (req: Request, res: Response) => {
        const data = await userService.addFriend(req.params.userId as string, req.user);
        return successResponse({ res, data });
    });

// Removes a friend, refuses a request or takes one back
router.delete(
    "/:userId/friend",
    authentication(),
    validation(validators.friend),
    async (req: Request, res: Response) => {
        await userService.removeFriend(req.params.userId as string, req.user);
        return successResponse({ res });
    });

router.patch(
    "/:userId/restore",
    authentication(),
    authorization(endpoint.restoreUser),
    validation(validators.restoreUser),
    async (req: Request, res: Response, next: NextFunction) => {
        const { userId } = req.params as unknown as RestoreUserParamsDto;
        const data = await userService.restoreProfile(userId);
        return successResponse({ res, data });
    });

export default router;