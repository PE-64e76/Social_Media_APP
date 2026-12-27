import { z } from "zod";

const id = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ObjectId");

// A form sends one repeated field as a plain string, not as an array.
const list = <T extends z.ZodType>(item: T) => z.preprocess(value => typeof value === "string" ? [value] : value, z.array(item).max(50));
const isUnique = (values: string[]) => new Set(values).size === values.length;

export const generalValidationFields = {
    id,
    idList: list(id).refine(isUnique, "Duplicated id"),
    stringList: list(z.string()),
    content: z.string().trim().max(5000),
    // For query strings: Boolean("false") is true, so the text itself has to be read.
    queryBoolean: z.stringbool(),
    email: z.email({ error: "Invalid email address" }).toLowerCase(),
    otp: z.string({ error: "OTP is required" }).regex(/^\d{6}$/),
    phone: z.string({ error: "Phone is required" })
        .regex(/^(02|2|\+2)?01[0-25]\d{8}$/),
    password: z.string({ error: "Password is required" }).regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\W).{9,26}$/, "Password must be 9 to 26 characters with a small letter, a capital letter and a symbol"),
    username: z.string({ error: "Username is required" }).trim().max(51)
        .regex(/^\S{2,25}\s+\S.{0,23}\S$/, "Username must be a first and a last name, 2 to 25 characters each"),
    confirmPassword: z.string({ error: "Confirm password is required" }),
    // multer has already checked the type and the size
    files: z.array(z.custom<Express.Multer.File>()),
};

export const paginationvalidationSchema = {
    query: z.strictObject({
        page: z.coerce.number().int().min(1).optional(),
        size: z.coerce.number().int().min(1).max(100).optional(),
        search: z.string().max(100).optional(),
    })
};

export type PaginateDto = z.infer<typeof paginationvalidationSchema.query>;
