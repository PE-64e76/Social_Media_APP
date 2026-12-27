import { HydratedDocument } from "mongoose";
import { JwtPayload } from "jsonwebtoken";
import { IChat, IUser, IUserDashboard } from "../../common/interfaces";
import { compareHash, generateDecryption } from "../../common/utils/security";
import { ACCESS_TOKEN_EXPIRES_IN } from "../../config/config.service";
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from "../../common/exceptions";
import { redisService, s3Service, TokenService } from "../../common/services";
import { ChatEnum, logoutEnum } from "../../common/enum";
import { PostRepository, CommentRepository, ChatRepository, UserRepository } from "../../DB/repository";
import { PUBLIC_USER_FIELDS } from "../../DB/model";
import { LogoutBodyDto, ProfileImageBodyDto, UpdatePasswordBodyDto, UpdateProfileBodyDto } from "./user.dto";
import { realtimeGateway } from "../realtime";

export class UserService {
    private readonly redis = redisService;
    private readonly tokenService = new TokenService();
    private readonly userRepository = new UserRepository();
    private readonly postRepository = new PostRepository();
    private readonly commentRepository = new CommentRepository();
    private readonly chatRepository = new ChatRepository();
    private readonly s3 = s3Service;

    async profileCoverImages(files: Express.Multer.File[] = [], user: HydratedDocument<IUser>) {
        if (!files.length) {
            throw new BadRequestException("Send at least one image");
        }
        const oldUrls = [...user.profileCoverPictures ?? []];
        user.profileCoverPictures = await this.s3.uploadAssets({ files, path: `Users/${user._id}/Profile/Cover` });
        await user.save();
        await this.s3.deleteAssets(oldUrls);
        return user.toJSON();
    }

    // The client uploads to this link. LamdaApp then saves the new picture on the user.
    async profileImage({ ContentType, Originalname }: ProfileImageBodyDto, user: HydratedDocument<IUser>): Promise<{ user: IUser, url: string; }> {
        const { url } = await this.s3.createPreSignedUploadLink({
            path: `Users/${user._id}/Profile`,
            ContentType,
            Originalname
        });
        return { user: user.toJSON(), url };
    }

    async profile(user: HydratedDocument<IUser>): Promise<{ user: IUser, groups: HydratedDocument<IChat>[]; }> {
        await user.populate([{ path: "friends", select: PUBLIC_USER_FIELDS }, { path: "friendRequests", select: PUBLIC_USER_FIELDS }]);
        const groups = await this.chatRepository.find({
            filter: { type: ChatEnum.ovm, participants: user._id },
            projection: { messages: 0 }
        });
        return { user: { ...user.toJSON(), ...(user.phone ? { phone: generateDecryption(user.phone) } : {}) }, groups };
    }

    // ─── Friends ─────────────────────────────────────────────────────────────

    async addFriend(userId: string, user: HydratedDocument<IUser>): Promise<{ status: "friends" | "requested"; }> {
        if (userId === user._id.toString()) {
            throw new BadRequestException("You cannot add yourself");
        }
        const other = await this.userRepository.findOne({ filter: { _id: userId } });
        if (!other) {
            throw new NotFoundException("Fail to find matching account");
        }

        const accepted = await this.userRepository.updateOne({
            filter: { _id: user._id, friendRequests: other._id },
            update: { $pull: { friendRequests: other._id }, $addToSet: { friends: other._id } }
        });
        if (accepted.modifiedCount) {
            await this.userRepository.updateOne({
                filter: { _id: other._id },
                update: { $pull: { friendRequests: user._id }, $addToSet: { friends: user._id } }
            });
            return { status: "friends" };
        }

        const sent = await this.userRepository.updateOne({
            filter: { _id: other._id, friends: { $ne: user._id } },
            update: { $addToSet: { friendRequests: user._id } }
        });
        if (!sent.matchedCount) {
            throw new ConflictException("You are already friends");
        }
        return { status: "requested" };
    }

    async removeFriend(userId: string, user: HydratedDocument<IUser>): Promise<void> {
        for (const [_id, other] of [[user._id, userId], [userId, user._id]]) {
            await this.userRepository.updateOne({ filter: { _id }, update: { $pull: { friends: other, friendRequests: other } } });
        }
    }

    // ─── Sessions ────────────────────────────────────────────────────────────

    async rotateToken(user: HydratedDocument<IUser>, decoded: JwtPayload, issuer: string) {
        if (Date.now() + 30000 < (decoded.iat as number + ACCESS_TOKEN_EXPIRES_IN) * 1000) {
            throw new ConflictException("Current access session still valid");
        }
        // Only one of two requests with the same token gets new credentials
        if (!await this.tokenService.revokeSession(decoded)) {
            throw new UnauthorizedException("Invalid login session");
        }
        return this.tokenService.createLoginCredentials(user, issuer);
    };

    async logout({ flag, FCM }: LogoutBodyDto, user: HydratedDocument<IUser>, decoded: JwtPayload) {
        if (flag === logoutEnum.All) {
            user.changeCredentialsTime = new Date();
            await user.save();
            await this.endAllConnections(user);
            return 200;
        }
        await this.tokenService.revokeSession(decoded);
        if (FCM) await this.redis.removeFCM(user._id, FCM);
        realtimeGateway.disconnectSession(decoded.jti as string);
        return 201;
    };

    private async endAllConnections(user: HydratedDocument<IUser>) {
        await this.redis.removeFCMUser(user._id);
        realtimeGateway.disconnectUser(user._id);
    }

    async updatePassword({ oldPassword, password }: UpdatePasswordBodyDto, user: HydratedDocument<IUser>, issuer: string) {
        if (!user.password || !await compareHash({ plaintext: oldPassword, cipherText: user.password })) {
            throw new ConflictException("Invalid old password");
        }
        // The model hashes the password on save
        user.password = password;
        user.changeCredentialsTime = new Date();
        await user.save();
        await this.endAllConnections(user);
        return await this.tokenService.createLoginCredentials(user, issuer);
    }

    async updateProfile({ username, phone, DOB, gender }: UpdateProfileBodyDto, user: HydratedDocument<IUser>): Promise<IUser> {
        if (username) user.username = username;
        if (phone) user.phone = phone;
        if (DOB) user.DOB = DOB;
        if (gender != null) user.gender = gender;
        await user.save();
        return user.toJSON();
    }

    async deleteProfile(user: HydratedDocument<IUser>, force: boolean = false) {
        // Read before the posts are gone
        const posts = force ? await this.postRepository.find({ filter: { createdBy: user._id, paranoid: false }, projection: { folderId: 1 } }) : [];
        const account = await this.userRepository.deleteOne({ filter: { _id: user._id }, force });
        if (!account.deletedCount) {
            throw new NotFoundException("Invalid Account");
        }
        await this.endAllConnections(user);
        if (force) {
            await this.userRepository.updateMany({
                filter: { $or: [{ friends: user._id }, { friendRequests: user._id }] },
                update: { $pull: { friends: user._id, friendRequests: user._id } }
            });
            for (const folder of [`Users/${user._id}`, `Story/${user._id}`, ...posts.map(({ folderId }) => `Post/${folderId}`)]) {
                await this.s3.deleteFolderByPrefix(folder);
            }
        }
        return account;
    };

    async restoreProfile(userId: string): Promise<IUser> {
        const deletedUser = await this.userRepository.findOne({
            filter: { _id: userId, paranoid: false, deletedAt: { $exists: true } }
        });
        if (!deletedUser) {
            throw new NotFoundException("Fail to find matching deleted account to restore");
        }

        await this.userRepository.restoreOne({
            filter: { _id: userId }
        });
        const user = await this.userRepository.findOne({
            filter: { _id: userId }
        });
        if (!user) {
            throw new NotFoundException("Fail to find matching account to restore");
        }
        return user.toJSON();
    }

    async dashboard(user: HydratedDocument<IUser>): Promise<IUserDashboard> {

        const postsCount = await this.postRepository.count({
            filter: { createdBy: user._id }
        });
        const commentsCount = await this.commentRepository.count({
            filter: { createdBy: user._id }
        });
        const friendsCount = user.friends?.length || 0;

        const reactionsAggregation = await this.postRepository.aggregate<{ totalReactions: number; }>({
            pipeline: [
                { $match: { createdBy: user._id } },
                { $project: { reactionsCount: { $size: { $ifNull: ["$reactions", []] } } } },
                { $group: { _id: null, totalReactions: { $sum: "$reactionsCount" } } }
            ]
        });
        const reactionsReceived = reactionsAggregation[0]?.totalReactions || 0;

        return { postsCount, commentsCount, reactionsReceived, friendsCount };
    }

}

export default new UserService();