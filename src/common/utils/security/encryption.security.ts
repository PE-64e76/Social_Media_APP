import crypto from "node:crypto";
import { ENC_SECRET_KEY } from "../../../config/config.service";

export const generateEncryption = (plaintext: string): string => {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-cbc", ENC_SECRET_KEY, iv);
    return `${iv.toString("hex")}:${cipher.update(plaintext, "utf-8", "hex")}${cipher.final("hex")}`;
};

export const generateDecryption = (cipherText: string): string => {
    const [iv = "", encryptedData = ""] = cipherText.split(":");
    const decipher = crypto.createDecipheriv("aes-256-cbc", ENC_SECRET_KEY, Buffer.from(iv, "hex"));
    return decipher.update(encryptedData, "hex", "utf-8") + decipher.final("utf-8");
};
