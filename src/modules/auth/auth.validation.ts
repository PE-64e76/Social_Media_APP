import { z } from "zod";
import { generalValidationFields } from "../../common/validation";

const { email, otp, password } = generalValidationFields;
const passwordMismatch = { path: ["confirmPassword"], error: "Password mismatch with confirm password" };

export const login = {
    body: z.strictObject({
        email,
        password,
        FCM: z.string().max(500).optional()
    })
};

export const signup = {
    body: login.body.omit({ FCM: true }).extend({
        username: generalValidationFields.username,
        confirmPassword: generalValidationFields.confirmPassword,
        phone: generalValidationFields.phone
    }).refine(data => data.password === data.confirmPassword, passwordMismatch)
};

export const signupWithGmail = {
    body: z.strictObject({ idToken: z.string().min(1) })
};

export const resendConfirmEmail = {
    body: z.strictObject({ email })
};

export const confirmEmail = {
    body: z.strictObject({ email, otp })
};

export const requestForgotPasswordCode = resendConfirmEmail;

export const verifyForgotPasswordCode = confirmEmail;

export const resetForgotPasswordCode = {
    body: z.strictObject({ email, otp, password })
};
