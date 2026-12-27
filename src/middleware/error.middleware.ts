import type { NextFunction, Request, Response } from "express";

interface IError extends Error {
    statusCode?: number,
}

const clientErrors = ["MulterError", "ValidationError", "CastError"];

export const globalErrorHandler = (error: IError, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);

    const status = clientErrors.includes(error.name) ? 400 : error.statusCode || 500;
    if (status >= 500) {
        console.error(error);
        return res.status(status).json({ message: "Internal server error" });
    }
    return res.status(status).json({ message: error.message, cause: error.cause });
};
