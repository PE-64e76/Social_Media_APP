import { NextFunction, Request, Response } from "express";
import { BadRequestException, MapGraphQLError } from "../common/exceptions";
import type { ZodError, ZodType } from "zod";

type KeyReqType = "body" | "params" | "query";
type SchemaType = Partial<Record<KeyReqType, ZodType>>;

const issuesOf = (error: ZodError) => error.issues.map(({ path, message }) => ({ path, message }));

export const validation = (schema: SchemaType) => {
    return (req: Request, res: Response, next: NextFunction) => {
        // Files only ever come from multer, never from the JSON body.
        if (req.body) {
            delete req.body.file;
            delete req.body.files;
            if (req.file) req.body.file = req.file;
            if (Array.isArray(req.files) && req.files.length) req.body.files = req.files;
        }

        const issues = [];
        for (const key of Object.keys(schema) as KeyReqType[]) {
            const result = schema[key]!.safeParse(req[key]);
            if (!result.success) {
                issues.push({ key, issues: issuesOf(result.error) });
                continue;
            }
            // Handlers must see the converted values. req.query has no setter in Express 5.
            Object.defineProperty(req, key, { value: result.data, writable: true, configurable: true, enumerable: true });
        }
        if (issues.length) {
            throw new BadRequestException("Validation error", { issues });
        }
        next();
    };
};

export const GQLValidation = async <T>(schema: ZodType, args: T): Promise<boolean> => {
    const result = schema.safeParse(args);
    if (!result.success) {
        throw MapGraphQLError(new BadRequestException("Validation Error", { issues: issuesOf(result.error) }));
    }
    return true;
};

export const SocketValidation = <T>(schema: ZodType<T>, args: unknown): T => {
    const result = schema.safeParse(args);
    if (!result.success) {
        throw new BadRequestException("Validation Error", { issues: issuesOf(result.error) });
    }
    return result.data;
};
