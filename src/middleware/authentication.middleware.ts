import type { NextFunction, Request, Response } from "express";
import { TokenTypeEnum } from "../common/enum";
import { UnauthorizedException } from "../common/exceptions";
import { TokenService } from "../common/services";

const tokenService = new TokenService();

export const authentication = (tokenType = TokenTypeEnum.ACCESS) => {
    return async (req: Request, res: Response, next: NextFunction) => {
        const [schema, credentials] = req.headers.authorization?.split(" ") || [];
        if (schema !== "Bearer" || !credentials) {
            throw new UnauthorizedException("Missing authentication key or invalid approach");
        }
        const { user, decoded } = await tokenService.decodeToken({ token: credentials, tokenType });
        req.user = user;
        req.decoded = decoded;
        next();
    };
};
