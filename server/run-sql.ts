import { PrismaClient } from "@prisma/client";

// Require an explicit isolated database for diagnostics.
const url = process.env.LOOP_LOCAL_DATABASE_URL;
if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
  throw new Error("Set LOOP_LOCAL_DATABASE_URL to a local PostgreSQL database.");
}
const prisma = new PrismaClient({ datasourceUrl: url });

async function run() {
  console.log("Connecting to PostgreSQL directly...");
  try {
    // 1. Get all tables in public schema
    console.log("\n--- Tables in public schema ---");
    const tables: any = await prisma.$queryRawUnsafe(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public'
    `);
    console.log(tables);

    // 2. Get columns of the 'messages' table
    console.log("\n--- 'messages' Table Columns ---");
    try {
      const columns: any = await prisma.$queryRawUnsafe(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns 
        WHERE table_name = 'messages' AND table_schema = 'public'
      `);
      console.log(columns);
    } catch (e: any) {
      console.log("messages table error:", e.message);
    }

    // 3. Get columns of 'notifications' table
    console.log("\n--- 'notifications' Table Columns ---");
    try {
      const columns: any = await prisma.$queryRawUnsafe(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns 
        WHERE table_name = 'notifications' AND table_schema = 'public'
      `);
      console.log(columns);
    } catch (e: any) {
      console.log("notifications table error:", e.message);
    }

    // 4. Get columns of 'follow_requests' table
    console.log("\n--- 'follow_requests' Table Columns ---");
    try {
      const columns: any = await prisma.$queryRawUnsafe(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns 
        WHERE table_name = 'follow_requests' AND table_schema = 'public'
      `);
      console.log(columns);
    } catch (e: any) {
      console.log("follow_requests table error:", e.message);
    }

  } catch (error) {
    console.error("Database SQL execution error:", error);
  } finally {
    await prisma.$disconnect();
  }
}

run();
