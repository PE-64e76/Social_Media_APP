import { z } from "zod";
import { generalValidationFields } from "../../common/validation";

export const createStory = {
    body: z.strictObject({
        content: generalValidationFields.content.optional(),
        files: generalValidationFields.files.optional(),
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

export const getUserStories = {
    params: z.strictObject({
        userId: generalValidationFields.id
    })
};

export const getStory = {
    params: z.strictObject({
        storyId: generalValidationFields.id
    })
};

export const viewStory = {
    params: z.strictObject({
        storyId: generalValidationFields.id
    })
};

export const deleteStory = {
    params: z.strictObject({
        storyId: generalValidationFields.id
    })
};

export const getUserStoriesGQL = z.strictObject({
    userId: generalValidationFields.id
});

export const getStoryGQL = z.strictObject({
    storyId: generalValidationFields.id
});

export const viewStoryGQL = z.strictObject({
    storyId: generalValidationFields.id
});

export const deleteStoryGQL = z.strictObject({
    storyId: generalValidationFields.id
});
