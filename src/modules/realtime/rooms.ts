import { Types } from "mongoose";

// Every socket joins the room of its user and the room of its login session.
export const userRoom = (userId: Types.ObjectId | string) => `user:${userId.toString()}`;
export const sessionRoom = (jti: string) => `session:${jti}`;
