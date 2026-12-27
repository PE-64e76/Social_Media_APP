import { mongo } from "mongoose";
import { OAuth2Client, TokenPayload } from "google-auth-library";
import { EmailEnum, ProviderEnum } from "../../common/enum";
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from "../../common/exceptions";
import { IUser } from "../../common/interfaces";
import { notificationService, redisService, TokenService } from "../../common/services";
import { emailEmitter, emailTemplate, sendEmail } from "../../common/utils/email";
import { compareHash, generateHash } from "../../common/utils/security";
import { UserRepository } from "../../DB/repository/user.repository";
import { ConfirmEmailDTO, LoginDTO, ResetForgotPasswordDTO, SignupDTO } from "./auth.dto";
import { GOOGLE_IDS } from "../../config/config.service";
import { ILoginResponse } from "./auth.entity";
import { createOtp } from "../../common/utils/otp";
import { realtimeGateway } from "../realtime";

const OTP_TTL = 2 * 60;
const MAX_OTP_ATTEMPTS = 5;
const MAX_OTP_REQUESTS = 3;
const OTP_REQUESTS_WINDOW = 6 * 60;
const OTP_BLOCK = 7 * 60;

type OtpKey = { email: string, subject: EmailEnum; };

export class AuthenticationService {
    private readonly tokenService = new TokenService();
    private readonly redis = redisService;
    private readonly userRepository = new UserRepository();
    private readonly notification = notificationService;
    private readonly google = new OAuth2Client();

    // Two signups with one email can both pass the check before it, the unique index stops the second.
    private createUser = async (data: Partial<IUser>) => {
        try {
            return await this.userRepository.createOne({ data });
        } catch (error: unknown) {
            if (error instanceof mongo.MongoServerError && error.code === 11000) {
                throw new ConflictException("Email exists");
            }
            throw error;
        }
    };

    // Signup with gmail
    private verifyGoogleAccount = async (idToken: string): Promise<TokenPayload> => {
        const ticket = await this.google.verifyIdToken({ idToken, audience: GOOGLE_IDS }).catch((error: unknown) => {
            throw new UnauthorizedException("Fail to verify this account with Google", error);
        });
        const payload = ticket.getPayload();
        if (!payload?.email_verified || !payload.email) {
            throw new BadRequestException("Fail to verify this account with Google");
        }
        return payload;
    };

    // Creates the account the first time, logs in after that
    signupWithGmail = async (idToken: string, issuer: string) => {
        const payload = await this.verifyGoogleAccount(idToken);
        const email = payload.email!.toLowerCase();

        const account = await this.userRepository.findOne({ filter: { email } });
        if (account) {
            if (account.provider != ProviderEnum.GOOGLE) {
                throw new ConflictException("Invalid login provider");
            }
            return { status: 200, credentials: await this.tokenService.createLoginCredentials(account, issuer) };
        }

        const firstName = (payload.given_name || payload.name || email).slice(0, 25);
        const lastName = payload.family_name?.slice(0, 25);
        const user = await this.createUser({
            firstName,
            ...(lastName ? { lastName } : {}),
            slug: [firstName, lastName].filter(Boolean).join(" ").replaceAll(/\s+/g, "-"),
            email,
            provider: ProviderEnum.GOOGLE,
            ...(payload.picture ? { profilePicture: payload.picture } : {}),
            confirmEmail: new Date(),
        });
        return { status: 201, credentials: await this.tokenService.createLoginCredentials(user, issuer) };
    };


    private async sendEmailOtp({ title, subject, email }: OtpKey & { title: string; }) {
        const key = { email, subject };
        if (await this.redis.ttl(this.redis.blockOtpKey(key)) > 0 || await this.redis.ttl(this.redis.otpKey(key)) > 0) return;

        const requests = await this.redis.increment({ key: this.redis.maxTrialOtpKey(key), ttl: OTP_REQUESTS_WINDOW });
        if (requests > MAX_OTP_REQUESTS) {
            await this.redis.set({ key: this.redis.blockOtpKey(key), value: "1", ttl: OTP_BLOCK });
            return;
        }
        const code = createOtp();
        await this.redis.deleteKey(this.redis.otpAttemptsKey(key));
        await this.redis.set({ key: this.redis.otpKey(key), value: await generateHash({ plaintext: `${code}` }), ttl: OTP_TTL });
        try {
            await sendEmail({ to: email, subject, html: emailTemplate({ code, title }) });
        } catch (error) {
            // Nobody received this code, so let them ask for another at once
            await this.redis.deleteKey(this.redis.otpKey(key));
            throw error;
        }
    }

    // In the background, and silent: the answer must not reveal who has an account, or how long until the next code.
    private requestOtp(otp: OtpKey & { title: string; }) {
        emailEmitter.emit("sendEmail", () => this.sendEmailOtp(otp));
    }

    private async checkOtp({ otp, ...key }: OtpKey & { otp: string; }) {
        const hashOtp = await this.redis.get(this.redis.otpKey(key));
        if (!hashOtp) {
            throw new NotFoundException("Expired otp");
        }
        // Counted before comparing, so many guesses sent together are all counted.
        const attempts = await this.redis.increment({ key: this.redis.otpAttemptsKey(key), ttl: OTP_TTL });
        if (attempts > MAX_OTP_ATTEMPTS) {
            await this.redis.deleteKey(this.redis.otpKey(key));
            throw new ConflictException("Too many wrong codes, request a new one");
        }
        if (!await compareHash({ plaintext: otp, cipherText: hashOtp })) {
            throw new ConflictException("Invalid otp");
        }
    }


    public async signup({ email, password, username, phone }: SignupDTO): Promise<IUser> {
        if (await this.userRepository.count({ filter: { email } })) {
            throw new ConflictException("Email exists");
        }
        const user = await this.createUser({ username, email, password, phone });
        this.requestOtp({ title: "Verify_Email", subject: EmailEnum.ConfirmEmail, email });
        return user.toJSON();
    }

    async confirmEmail({ otp, email }: ConfirmEmailDTO): Promise<void> {
        const account = await this.userRepository.findOne({
            filter: { email, confirmEmail: { $exists: false }, provider: ProviderEnum.SYSTEM }
        });
        if (!account) {
            throw new NotFoundException("Expired otp");
        }
        await this.checkOtp({ email, otp, subject: EmailEnum.ConfirmEmail });

        account.confirmEmail = new Date();
        await account.save();
        await this.redis.deleteKey(this.redis.otpKey({ email, subject: EmailEnum.ConfirmEmail }));
    }

    reSendConfirmEmail = async (email: string): Promise<void> => {
        const isWaiting = await this.userRepository.count({
            filter: { email, confirmEmail: { $exists: false }, provider: ProviderEnum.SYSTEM }
        });
        if (isWaiting) this.requestOtp({ title: "Verify_Email", subject: EmailEnum.ConfirmEmail, email });
    };

    async login({ email, password, FCM }: LoginDTO, issuer: string): Promise<ILoginResponse> {
        const user = await this.userRepository.findOne({
            filter: { email, provider: ProviderEnum.SYSTEM, confirmEmail: { $exists: true } },
        });
        if (!user || !await compareHash({ plaintext: password, cipherText: user.password })) {
            throw new NotFoundException('Invalid login credentials');
        }

        if (FCM) {
            await this.redis.addFCM(user._id, FCM);
            const tokens = await this.redis.getFCMs(user._id);
            await this.notification.sendNotifications({ tokens, data: { title: "login", body: `New Login at ${new Date()}` } });
        }
        return await this.tokenService.createLoginCredentials(user, issuer);
    }


    // Forgot-password
    private findConfirmed = (email: string) => this.userRepository.findOne({
        filter: { email, confirmEmail: { $exists: true }, provider: ProviderEnum.SYSTEM }
    });

    requestForgotPasswordCode = async (email: string): Promise<void> => {
        if (await this.findConfirmed(email)) {
            this.requestOtp({ title: "Forgot_Password", subject: EmailEnum.ForgotPassword, email });
        }
    };

    verifyForgotPasswordCode = async ({ email, otp }: ConfirmEmailDTO): Promise<void> => {
        await this.checkOtp({ email, otp, subject: EmailEnum.ForgotPassword });
    };

    resetForgotPasswordCode = async ({ email, otp, password }: ResetForgotPasswordDTO): Promise<void> => {
        await this.verifyForgotPasswordCode({ email, otp });
        const account = await this.findConfirmed(email);
        if (!account) {
            throw new NotFoundException("Expired otp");
        }
        // The model hashes the password on save
        account.password = password;
        account.changeCredentialsTime = new Date();
        await account.save();
        await this.redis.deleteKey(this.redis.otpKey({ email, subject: EmailEnum.ForgotPassword }));
        await this.redis.removeFCMUser(account._id);
        realtimeGateway.disconnectUser(account._id);
    };
}

export default new AuthenticationService();
