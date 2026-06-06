import { PrismaClient } from "@prisma/client";
import dotenv from "dotenv";
import path from "path";

// Force load and override env variables from server's .env file
dotenv.config({ path: path.resolve(__dirname, "../../.env"), override: true });

const prisma = new PrismaClient();

export default prisma;
