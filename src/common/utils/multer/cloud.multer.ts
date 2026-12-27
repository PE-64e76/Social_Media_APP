import multer from "multer";
import { fileFilter } from "./validation.multer";

export const cloudFileUpload = ({ validation, maxSize = 2 }: { validation: string[], maxSize?: number; }) => {
    return multer({ fileFilter: fileFilter(validation), storage: multer.memoryStorage(), limits: { fileSize: maxSize * 1024 * 1024 } });
};
