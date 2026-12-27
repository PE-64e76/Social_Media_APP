import { connect } from "mongoose";
import { DB_URI } from "../config/config.service";

export const connectDB = async () => {
    await connect(DB_URI, { serverSelectionTimeoutMS: 10000 });
    console.log(`DB connected successfully 📊`);
};
