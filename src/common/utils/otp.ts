import { randomInt } from "node:crypto";

export const createOtp = () => randomInt(100000, 1000000);
