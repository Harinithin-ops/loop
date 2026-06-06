import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, ".env"), override: true });

import express from 'express';
import cors from 'cors';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@as-integrations/express5';
import http from 'http';
import { makeExecutableSchema } from '@graphql-tools/schema';
import { WebSocketServer } from 'ws';
import { useServer } from 'graphql-ws/use/ws';

import { typeDefs } from './graphql/schema';
import { resolvers } from './graphql/resolvers';
import prisma from './graphql/utils/db';

async function autoFixRLS() {
  console.log("🛠️ Running automatic database schema self-healing and RLS configuration...");
  try {
    // 1. Ensure columns exist on public.messages table
    await prisma.$executeRawUnsafe(`
      ALTER TABLE public.messages
      ADD COLUMN IF NOT EXISTS sender_id uuid,
      ADD COLUMN IF NOT EXISTS receiver_id uuid,
      ADD COLUMN IF NOT EXISTS is_read boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS status text DEFAULT 'sent',
      ADD COLUMN IF NOT EXISTS created_at timestamp with time zone DEFAULT now();
    `);

    // 2. Sync data from camelCase columns (created by Prisma or other setups) to snake_case columns
    try {
      await prisma.$executeRawUnsafe(`
        UPDATE public.messages 
        SET sender_id = "senderId" 
        WHERE sender_id IS NULL AND "senderId" IS NOT NULL;
      `);
      await prisma.$executeRawUnsafe(`
        UPDATE public.messages 
        SET receiver_id = "receiverId" 
        WHERE receiver_id IS NULL AND "receiverId" IS NOT NULL;
      `);
      await prisma.$executeRawUnsafe(`
        UPDATE public.messages 
        SET created_at = "createdAt" 
        WHERE created_at IS NULL AND "createdAt" IS NOT NULL;
      `);
    } catch (e: any) {
      console.log("ℹ️ camelCase sync skipped or already completed: " + e.message);
    }

    // 3. Create push_subscriptions table
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS public.push_subscriptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
        endpoint text NOT NULL,
        p256dh text NOT NULL,
        auth text NOT NULL,
        created_at timestamp with time zone DEFAULT now()
      );
    `);

    // 4. Configure RLS on messages
    await prisma.$executeRawUnsafe(`ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;`);
    
    // Drop outdated policies
    const policies = [
      "Allow users to read their own messages",
      "Allow users to send messages",
      "Allow receivers to update messages",
      "Users can view their messages",
      "Users can send messages",
      "Receivers can mark as read",
      "Allow anyone to view messages",
      "Allow anyone to send messages",
      "Allow anyone to update messages"
    ];
    for (const p of policies) {
      try {
        await prisma.$executeRawUnsafe(`DROP POLICY IF EXISTS "${p}" ON public.messages;`);
      } catch (e) {}
    }

    // Create public policies for messages (crucial for demo user access)
    await prisma.$executeRawUnsafe(`
      CREATE POLICY "Allow anyone to view messages" ON public.messages FOR SELECT TO public USING (true);
    `);
    await prisma.$executeRawUnsafe(`
      CREATE POLICY "Allow anyone to send messages" ON public.messages FOR INSERT TO public WITH CHECK (true);
    `);
    await prisma.$executeRawUnsafe(`
      CREATE POLICY "Allow anyone to update messages" ON public.messages FOR UPDATE TO public USING (true);
    `);

    // 5. Configure RLS on push_subscriptions
    await prisma.$executeRawUnsafe(`ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;`);
    
    const pushPolicies = [
      "Allow anyone to view subscriptions",
      "Allow anyone to insert subscriptions",
      "Allow anyone to delete subscriptions"
    ];
    for (const p of pushPolicies) {
      try {
        await prisma.$executeRawUnsafe(`DROP POLICY IF EXISTS "${p}" ON public.push_subscriptions;`);
      } catch (e) {}
    }

    await prisma.$executeRawUnsafe(`
      CREATE POLICY "Allow anyone to view subscriptions" ON public.push_subscriptions FOR SELECT TO public USING (true);
    `);
    await prisma.$executeRawUnsafe(`
      CREATE POLICY "Allow anyone to insert subscriptions" ON public.push_subscriptions FOR INSERT TO public WITH CHECK (true);
    `);
    await prisma.$executeRawUnsafe(`
      CREATE POLICY "Allow anyone to delete subscriptions" ON public.push_subscriptions FOR DELETE TO public USING (true);
    `);

    // 6. Enable Realtime on both tables in Supabase
    try {
      await prisma.$executeRawUnsafe(`ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;`);
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(`ALTER PUBLICATION supabase_realtime ADD TABLE public.push_subscriptions;`);
    } catch (e) {}

    console.log("✅ Automatic database self-healing completed successfully!");
  } catch (error: any) {
    console.warn("⚠️ Database schema/RLS self-heal warning:", error.message || error);
  }
}


async function startServer() {
  // Execute database RLS self-heal task on startup
  autoFixRLS().catch(err => console.error("RLS fix startup background error:", err));

  const app = express();
  const httpServer = http.createServer(app);

  // Create the executable schema for both HTTP and WebSocket
  const schema = makeExecutableSchema({ typeDefs, resolvers });

  // Setup WebSocket server for subscriptions
  const wsServer = new WebSocketServer({
    server: httpServer,
    path: '/graphql',
  });
  const serverCleanup = useServer({ schema }, wsServer);

  // Setup Apollo Server
  const server = new ApolloServer({
    schema,
    plugins: [
      {
        async serverWillStart() {
          return {
            async drainServer() {
              await serverCleanup.dispose();
            },
          };
        },
      },
    ],
  });

  await server.start();

  app.use(cors({
    origin: true, // Allow all origins for multi-user deployment (restrict in production as needed)
    credentials: true,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }));
  app.use(express.json({ limit: "10mb" }));

  app.get('/api/debug-db', async (req: express.Request, res: express.Response) => {
    console.log("🔍 debug-db endpoint hit, triggering autoFixRLS...");
    try {
      // 1. Test database connection
      await prisma.$connect();
      // 2. Run schema auto-fix
      await autoFixRLS();
      res.json({ status: "success", message: "autoFixRLS executed successfully" });
    } catch (err: any) {
      console.error("❌ debug-db error:", err);
      res.status(500).json({ status: "error", message: err.message, stack: err.stack });
    }
  });
  
  // Register Apollo Server middleware for Express 5
  app.use('/graphql', expressMiddleware(server, {
    context: async ({ req }) => ({
      // Pass auth headers into context so resolvers can identify users
      authToken: req.headers.authorization || null,
    }),
  }));

  // Use a different port if 4000 is taken, but stick to 4000 as default
  const PORT = parseInt(process.env.PORT || "4000", 10);
  const HOST = process.env.HOST || "0.0.0.0"; // Bind to all interfaces for multi-user deployment
  
  httpServer.listen(PORT, HOST, () => {
    console.log(`🚀 Loop AI Server ready at http://${HOST}:${PORT}/graphql`);
    console.log(`🚀 Subscriptions ready at ws://${HOST}:${PORT}/graphql`);
    console.log(`📡 Accepting connections from all network interfaces`);
  });
}

startServer().catch((err) => {
  console.error('Error starting server:', err);
});
