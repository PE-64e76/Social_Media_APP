import { z } from "zod";
import { AvailabilityEnum, ReactionEnum } from "../../common/enum";
import { generalValidationFields, paginationvalidationSchema } from "../../common/validation";

const availability = z.coerce.number().pipe(z.enum(AvailabilityEnum));

export const createPost = {
    body: z.strictObject({
        content: generalValidationFields.content.optional(),
        files: generalValidationFields.files.optional(),
        tags: generalValidationFields.idList.optional(),
        availability: availability.default(AvailabilityEnum.PUBLIC)
    }).superRefine((args, ctx) => {
        if (!args.files?.length && !args.content) {
            ctx.addIssue({
                code: "custom",
                path: ['content'],
                message: "Content is required"
            });
        }
    })
};

export const updatePost = {
    params: z.strictObject({
        postId: generalValidationFields.id
    }),
    body: z.strictObject({
        content: generalValidationFields.content.optional(),
        removeFiles: generalValidationFields.stringList.optional(),
        removeTags: generalValidationFields.idList.optional(),
        files: generalValidationFields.files.optional(),
        tags: generalValidationFields.idList.optional(),
        availability: availability.optional()
    }).superRefine((args, ctx) => {
        if (!Object.values(args)?.length) {
            ctx.addIssue({
                code: "custom",
                message: "Insert data to update"
            });
        }
    })
};



export const reactPost = {
    params: z.strictObject({
        postId: generalValidationFields.id
    }),
    body: z.strictObject({
        react: z.enum(ReactionEnum)
    })
};

export const reactOnPostGQL = z.strictObject({
    postId: generalValidationFields.id,
    react: z.enum(ReactionEnum)
});

export const unreactPost = {
    params: z.strictObject({
        postId: generalValidationFields.id
    })
};

export const unreactOnPostGQL = z.strictObject({
    postId: generalValidationFields.id
});

export const deletePost = {
    params: z.strictObject({
        postId: generalValidationFields.id
    }),
    query: z.strictObject({
        force: generalValidationFields.queryBoolean.optional()
    })
};

export const restorePost = {
    params: z.strictObject({
        postId: generalValidationFields.id
    })
};

export const deletePostGQL = z.strictObject({
    postId: generalValidationFields.id,
    force: z.boolean().optional()
});

export const restorePostGQL = z.strictObject({
    postId: generalValidationFields.id
});

export const profilePosts = {
    params: z.strictObject({
        userId: generalValidationFields.id
    }),
    query: paginationvalidationSchema.query
};

export const profilePostsGQL = z.strictObject({
    userId: generalValidationFields.id,
    ...paginationvalidationSchema.query.shape,
});