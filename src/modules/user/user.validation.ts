import { z } from "zod";
import { generalValidationFields } from "../../common/validation";
import { GenderEnum, logoutEnum } from "../../common/enum";
import { fileFieldValidation } from "../../common/utils/multer";

const { id, password } = generalValidationFields;

export const updatePassword = {
    body: z.strictObject({
        oldPassword: password,
        password,
        confirmPassword: generalValidationFields.confirmPassword
    })
        .refine(data => data.password === data.confirmPassword, { path: ["confirmPassword"], error: "Password mismatch with confirm password" })
        .refine(data => data.password !== data.oldPassword, { path: ["password"], error: "New password cannot be the same as old password" })
};

export const profileGQL = z.strictObject({
    search: z.string().min(2).optional()
});

export const updateProfileGQL = z.strictObject({
    username: generalValidationFields.username.optional(),
    phone: generalValidationFields.phone.optional(),
    DOB: z.coerce.date().optional(),
    gender: z.enum(GenderEnum).optional(),
}).refine(args => Object.keys(args).length, "Insert data to update");

export const updateProfile = {
    body: updateProfileGQL
};

export const profileImage = {
    body: z.strictObject({
        ContentType: z.enum(fileFieldValidation.image),
        Originalname: z.string().trim().min(1).max(200).regex(/^[^/\\]+$/, "Invalid file name")
    })
};

// The body is optional: without a flag, only this session ends.
export const logout = {
    body: z.strictObject({
        flag: z.enum(logoutEnum).default(logoutEnum.ONE),
        FCM: z.string().max(500).optional()
    }).default({ flag: logoutEnum.ONE })
};

export const deleteProfile = {
    query: z.strictObject({
        force: generalValidationFields.queryBoolean.optional()
    })
};

export const friend = {
    params: z.strictObject({ userId: id })
};

export const restoreUser = friend;

export const deleteProfileGQL = z.strictObject({
    force: z.boolean().optional()
});

export const restoreUserGQL = restoreUser.params;
