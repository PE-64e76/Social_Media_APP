// Matches the text as typed. Without the escaping, a user could send a pattern that keeps the database busy.
export const containsText = (search: string) => ({ $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" });
