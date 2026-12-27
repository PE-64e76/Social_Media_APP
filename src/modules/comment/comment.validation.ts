import { z } from "zod";
import { generalValidationFields } from "../../common/validation";
import { paginationvalidationSchema } from "../../common/validation";
import { ReactionEnum } from "../../common/enum";

export const createComment = {
    params: z.strictObject({
        postId: generalValidationFields.id
    }),
    body: z.strictObject({
        content: generalValidationFields.content.optional(),
        files: generalValidationFields.files.optional(),
        tags: generalValidationFields.idList.optional(),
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

export const replayOnComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    }),
    body: createComment.body
};

export const commentList = {
    params: z.strictObject({
        postId: generalValidationFields.id
    }),
    query: paginationvalidationSchema.query
};

export const getComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    })
};

export const updateComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    }),
    body: z.strictObject({
        content: generalValidationFields.content.optional(),
        removeFiles: generalValidationFields.stringList.optional(),
        removeTags: generalValidationFields.idList.optional(),
        files: generalValidationFields.files.optional(),
        tags: generalValidationFields.idList.optional(),
    }).superRefine((args, ctx) => {
        if (!Object.values(args)?.length) {
            ctx.addIssue({
                code: "custom",
                message: "Insert data to update"
            });
        }
    })
};

export const deleteComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    }),
    query: z.strictObject({
        force: generalValidationFields.queryBoolean.optional()
    })
};

export const restoreComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    })
};

export const reactComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    }),
    body: z.strictObject({
        react: z.enum(ReactionEnum)
    })
};

export const unreactComment = {
    params: z.strictObject({
        postId: generalValidationFields.id,
        commentId: generalValidationFields.id
    })
};

export const commentListGQL = z.strictObject({
    postId: generalValidationFields.id,
    ...paginationvalidationSchema.query.shape,
});

export const getCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
});

export const createCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    content: generalValidationFields.content.optional(),
    tags: generalValidationFields.idList.optional(),
}).superRefine((args, ctx) => {
    if (!args.content) {
        ctx.addIssue({
            code: "custom",
            path: ['content'],
            message: "Content is required"
        });
    }
});

export const replayOnCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
    content: generalValidationFields.content.optional(),
    tags: generalValidationFields.idList.optional(),
}).superRefine((args, ctx) => {
    if (!args.content) {
        ctx.addIssue({
            code: "custom",
            path: ['content'],
            message: "Content is required"
        });
    }
});

export const updateCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
    content: generalValidationFields.content.optional(),
    tags: generalValidationFields.idList.optional(),
    removeTags: generalValidationFields.idList.optional(),
});

export const deleteCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
    force: z.boolean().optional(),
});

export const restoreCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
});

export const reactCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
    react: z.enum(ReactionEnum)
});

export const unreactCommentGQL = z.strictObject({
    postId: generalValidationFields.id,
    commentId: generalValidationFields.id,
});

