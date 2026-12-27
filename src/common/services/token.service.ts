import jwt, { JwtPayload } from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { HydratedDocument } from 'mongoose';
import { ACCESS_TOKEN_EXPIRES_IN, REFRESH_TOKEN_EXPIRES_IN, SYSTEM_ACCESS_TOKEN_SECRET_KEY, SYSTEM_REFRESH_TOKEN_SECRET_KEY, USER_ACCESS_TOKEN_SECRET_KEY, USER_REFRESH_TOKEN_SECRET_KEY } from '../../config/config.service';
import { RoleEnum, TokenTypeEnum } from '../enum';
import { UnauthorizedException } from '../exceptions';
import { redisService } from './redis.service';
import { UserRepository } from '../../DB/repository/user.repository';
import { IUser } from '../interfaces';

export class TokenService {
    private readonly userRepository = new UserRepository();
    private readonly redis = redisService;

    private getSecret(tokenType: TokenTypeEnum, level: RoleEnum): string {
        const isRefresh = tokenType === TokenTypeEnum.REFRESH;
        if (level === RoleEnum.ADMIN) {
            return isRefresh ? SYSTEM_REFRESH_TOKEN_SECRET_KEY : SYSTEM_ACCESS_TOKEN_SECRET_KEY;
        }
        return isRefresh ? USER_REFRESH_TOKEN_SECRET_KEY : USER_ACCESS_TOKEN_SECRET_KEY;
    }

    private verify(token: string, tokenType: TokenTypeEnum): JwtPayload {
        try {
            // The audience only picks the secret. Nothing else is read before the signature is checked.
            const [approach, level] = (jwt.decode(token) as JwtPayload).aud ?? [];
            if (Number(approach) === tokenType) {
                return jwt.verify(token, this.getSecret(tokenType, Number(level)), { algorithms: ["HS256"] }) as JwtPayload;
            }
        } catch {
            throw new UnauthorizedException("Invalid or expired token");
        }
        throw new UnauthorizedException(`Expected ${TokenTypeEnum[tokenType].toLowerCase()} token`);
    }

    async decodeToken({ token, tokenType = TokenTypeEnum.ACCESS }: { token: string, tokenType?: TokenTypeEnum; }): Promise<{ user: HydratedDocument<IUser>, decoded: JwtPayload; }> {
        const decoded = this.verify(token, tokenType);
        if (await this.redis.get(this.redis.revokeTokenKey({ userId: decoded.sub as string, jti: decoded.jti as string }))) {
            throw new UnauthorizedException("Invalid login session");
        }
        const user = await this.userRepository.findOne({ filter: { _id: decoded.sub } });
        // issuedAt is in milliseconds: iat has whole seconds, which would refuse the token created right after a password change.
        if (!user || (user.changeCredentialsTime && user.changeCredentialsTime.getTime() > decoded.issuedAt)) {
            throw new UnauthorizedException("Invalid login session");
        }
        return { user, decoded };
    }

    async createLoginCredentials(user: HydratedDocument<IUser>, issuer: string): Promise<{ access_token: string, refresh_token: string; }> {
        const jwtid = randomUUID();
        const issuedAt = Date.now();
        const sign = (tokenType: TokenTypeEnum, expiresIn: number) => jwt.sign(
            { issuedAt },
            this.getSecret(tokenType, user.role),
            { subject: user._id.toString(), issuer, audience: [String(tokenType), String(user.role)], expiresIn, jwtid }
        );
        return {
            access_token: sign(TokenTypeEnum.ACCESS, ACCESS_TOKEN_EXPIRES_IN),
            refresh_token: sign(TokenTypeEnum.REFRESH, REFRESH_TOKEN_EXPIRES_IN)
        };
    }

    // Ends one session. False when it was already ended.
    async revokeSession({ sub, iat, jti }: JwtPayload): Promise<boolean> {
        return await this.redis.setIfAbsent({
            key: this.redis.revokeTokenKey({ userId: sub as string, jti: jti as string }),
            value: "1",
            ttl: Math.max(1, (iat as number) + REFRESH_TOKEN_EXPIRES_IN - Math.floor(Date.now() / 1000))
        });
    }
}
