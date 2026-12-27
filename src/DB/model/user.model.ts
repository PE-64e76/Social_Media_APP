import { HydratedDocument, Model, model, models, Schema } from "mongoose";
import { GenderEnum, ProviderEnum, RoleEnum } from "../../common/enum";
import { IUser } from "../../common/interfaces";
import { generateEncryption, generateHash } from "../../common/utils/security";
import { Types } from "mongoose";
import { StoryModel } from "./story.model";
import { PostModel } from "./post.model";
import { CommentModel } from "./comment.model";

// What other users may see
export const PUBLIC_USER_FIELDS = "firstName lastName slug gender profilePicture";

export const publicUser = ({ _id, username, slug, gender, profilePicture }: HydratedDocument<IUser>) => ({ _id, username, slug, gender, profilePicture });

const isSystemAccount = function (this: IUser) {
    return this.provider == ProviderEnum.SYSTEM;
};

const userSchema = new Schema<IUser>({

    firstName: { type: String, required: [true, "First name is required"], maxLength: 25 },
    // Google accounts may have no last name
    lastName: { type: String, required: isSystemAccount, maxLength: 25 },
    slug: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: {
        type: String, required: isSystemAccount
    },
    phone: { type: String, required: isSystemAccount },
    profilePicture: { type: String, required: false },
    profileCoverPictures: { type: [String] },
    
    friends: [{ type: Types.ObjectId, ref: "User" }],
    friendRequests: [{ type: Types.ObjectId, ref: "User" }],

    DOB: { type: Date, required: false },
    deletedAt: { type: Date },
    restoredAt: { type: Date },
    confirmEmail: { type: Date },
    changeCredentialsTime: { type: Date },

    gender: { type: Number, enum: GenderEnum, default: GenderEnum.MALE },
    provider: { type: Number, enum: ProviderEnum, default: ProviderEnum.SYSTEM },
    role: { type: Number, enum: RoleEnum, default: RoleEnum.USER },

}, {
    timestamps: true,
    toJSON: {
        virtuals: true,
        // The phone is stored encrypted. Only UserService.profile returns it, to its owner.
        transform: (doc, { password, phone, changeCredentialsTime, __v, ...user }) => user
    },
    toObject: { virtuals: true },
    strict: true,
    strictQuery: true,
    collection: "SOCIAL_APP_Users"
});

userSchema.pre(["find", "findOne", "countDocuments"], function () {
    if (this.getQuery().paranoid == false) {
        this.setQuery({
            ...this.getQuery(),
        });
    } else {
        this.setQuery({
            ...this.getQuery(),
            deletedAt: { $exists: false }
        });
    }
});

userSchema.pre(["updateOne", "findOneAndUpdate"], async function () {
    const update = this.getUpdate() as HydratedDocument<IUser>;

    if (update.deletedAt) {
        this.setUpdate({
            ...update,
            $unset: { restoredAt: 1 }
        });

        const { force: _force, ...lookupFilter } = this.getQuery();
        const users = await this.model.find(lookupFilter).select("_id");
        const userIds = users.map(user => user._id);
        if (userIds.length) {
            await PostModel.updateMany({ createdBy: { $in: userIds } }, { deletedAt: update.deletedAt });
            await CommentModel.updateMany({ createdBy: { $in: userIds } }, { deletedAt: update.deletedAt });
            await StoryModel.deleteMany({ createdBy: { $in: userIds } });
        }
    }
    if (update.restoredAt) {
        // Brings back what was deleted with the account, not what its owner had deleted before.
        const users = await this.model.find({ ...this.getQuery(), paranoid: false }).select("_id deletedAt");
        for (const { _id, deletedAt } of users) {
            const restore = { restoredAt: new Date(), $unset: { deletedAt: 1 } } as const;
            const posts = await PostModel.find({ createdBy: _id, deletedAt, paranoid: false }).select("_id");
            await PostModel.updateMany({ createdBy: _id, deletedAt, paranoid: false }, restore);
            await CommentModel.updateMany({ $or: [{ createdBy: _id }, { postId: { $in: posts.map(post => post._id) } }], deletedAt, paranoid: false }, restore);
        }
        this.setQuery({
            ...this.getQuery(),
            paranoid: false,
            deletedAt: { $exists: true }
        });
        this.setUpdate({
            ...this.getUpdate(),
            $unset: { deletedAt: 1 }
        });
    }
    if (this.getQuery().paranoid == false) {
        this.setQuery({
            ...this.getQuery(),
        });
    } else {
        this.setQuery({
            ...this.getQuery(),
            deletedAt: { $exists: false }
        });
    }
});

userSchema.pre(["deleteOne", "findOneAndDelete"], async function () {
    const force = this.getQuery().force == true;
    if (force) {
        this.setQuery({
            ...this.getQuery(),
        });
    } else {
        this.setQuery({
            ...this.getQuery(),
            deletedAt: { $exists: false }
        });
    }

    if (force) {
        const { force: _force, ...lookupFilter } = this.getQuery();
        const users = await this.model.find(lookupFilter).select("_id");
        const userIds = users.map(user => user._id);
        if (userIds.length) {
            await PostModel.deleteMany({ createdBy: { $in: userIds }, force: true });
            await CommentModel.deleteMany({ createdBy: { $in: userIds }, force: true });
            await StoryModel.deleteMany({ createdBy: { $in: userIds } });
        }
    }
});

userSchema.virtual("username").set(function (value: string) {
    const [firstName, ...rest] = value.trim().split(/\s+/);
    this.firstName = firstName as string;
    this.lastName = rest.join(" ");
    this.slug = value.trim().replaceAll(/\s+/g, "-");
}).get(function () {
    return [this.firstName, this.lastName].filter(Boolean).join(" ");
});

userSchema.pre("save", async function () {
    if (this.password && this.isModified("password")) {
        this.password = await generateHash({ plaintext: this.password });
    }
    if (this.phone && this.isModified("phone")) {
        this.phone = generateEncryption(this.phone);
    }
});

export const UserModel: Model<IUser> = models.User || model<IUser>("User", userSchema);
