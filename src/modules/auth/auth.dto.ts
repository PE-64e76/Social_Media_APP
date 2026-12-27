import { z } from "zod";
import { confirmEmail, login, resetForgotPasswordCode, signup } from "./auth.validation";

export type SignupDTO = z.infer<typeof signup.body>;
export type LoginDTO = z.infer<typeof login.body>;
export type ConfirmEmailDTO = z.infer<typeof confirmEmail.body>;
export type ResetForgotPasswordDTO = z.infer<typeof resetForgotPasswordCode.body>;
