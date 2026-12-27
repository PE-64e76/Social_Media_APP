import { rateLimit } from "express-rate-limit";
import { NODE_ENV } from "../config/config.service";

// shortcut: counts in this process's memory, move it to a Redis store when running more than one instance
export const limiter = (limit: number) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: NODE_ENV === "production" ? limit : 1000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again later" },
});
