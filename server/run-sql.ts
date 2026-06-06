import { PrismaClient } from "@prisma/client";

// Using port 5432 for a direct database connection
const url = "postgres://postgres.ztxwiifetmyrfrxphcdb:12345678@db.ztxwiifetmyrfrxphcdb.supabase.co:5432/postgres";
const prisma = new PrismaClient({
  datasources: {
    db: { url }
  }
});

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
