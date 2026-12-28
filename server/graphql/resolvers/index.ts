import prisma from '../utils/db';
import { detectFakeNews } from '../services/ai/fakeNews';
import { detectToxicity } from '../services/ai/toxicity';
import { translateText } from '../services/ai/translation';
import { generateImageCaption } from '../services/ai/caption';
import { rankFeed } from '../services/ai/recommendation';
import { GraphQLError, type GraphQLResolveInfo } from 'graphql';
import { PubSub, withFilter } from 'graphql-subscriptions';

const pubsub = new PubSub();

type AuthContext = { authToken?: unknown };

async function requireUserId({ authToken }: AuthContext = {}): Promise<string> {
  const token = typeof authToken === "string" ? authToken.match(/^Bearer ([^\s]+)$/i)?.[1] : undefined;
  if (!token) throw new GraphQLError("Authentication required", { extensions: { code: "UNAUTHENTICATED" } });

  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new GraphQLError("Authentication unavailable");

  const response = await fetch(new URL("/auth/v1/user", url), {
    headers: { apikey: key, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (response.ok) {
    const user = await response.json() as { id?: string };
    if (user.id) return user.id;
  }
  throw new GraphQLError("Authentication required", { extensions: { code: "UNAUTHENTICATED" } });
}

function forbidden(): never {
  throw new GraphQLError("Forbidden", { extensions: { code: "FORBIDDEN" } });
}

async function requireAiSlot(context: AuthContext) {
  await requireUserId(context);
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let allowed: unknown;
  try {
    const response = await fetch(new URL("/rest/v1/rpc/loop_take_ai_slot", url), {
      method: "POST",
      headers: { apikey: key!, Authorization: String(context.authToken), "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error("Quota unavailable");
    allowed = await response.json();
  } catch {
    throw new GraphQLError("AI is temporarily unavailable", { extensions: { code: "SERVICE_UNAVAILABLE" } });
  }
  if (allowed !== true) throw new GraphQLError("AI limit reached", { extensions: { code: "RATE_LIMITED" } });
}

function badInput(): never {
  throw new GraphQLError("Invalid input", { extensions: { code: "BAD_USER_INPUT" } });
}

function boundedText(value: string, max: number): string {
  if (!value.trim() || value.length > max) badInput();
  return value.trim();
}

function identifier(value: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(value)) badInput();
  return value;
}

async function requireActor(context: AuthContext, claimedId: string) {
  const actor = await requireUserId(context);
  if (actor !== claimedId) forbidden();
  return actor;
}

async function isChatMember(chatId: string, userId: string) {
  return !!await prisma.chatMember.findFirst({ where: { chatId, userId }, select: { userId: true } });
}

export const resolvers = {
  Query: {
    hello: () => 'Hello from Loop AI Server!',
    me: async (_: unknown, { userId }: { userId: string }, context: AuthContext) => {
      return prisma.user.findUnique({ where: { id: await requireActor(context, userId) } });
    },
    users: async () => {
      return await prisma.user.findMany();
    },
    user: async (_: any, { id }: { id: string }) => {
      return await prisma.user.findUnique({ where: { id: identifier(id) } });
    },
    posts: async () => {
      return await prisma.post.findMany({
        orderBy: { createdAt: 'desc' }
      });
    },
    post: async (_: any, { id }: { id: string }) => {
      return await prisma.post.findUnique({ where: { id: identifier(id) } });
    },
    feed: async (_: unknown, { userId }: { userId: string }, context: AuthContext) => {
      await requireActor(context, userId);
      // Get the user and their saves to build a profile
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: { saves: { include: { post: true } }, likes: { include: { post: true } } }
      });
      
      const allPosts = await prisma.post.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50 // Limit candidate pool
      });
      
      if (!user) return allPosts;

      // Extract a simplified profile string based on recent interactions
      const profileItems = [
        user.bio || '',
        ...user.saves.map((s: any) => s.post.caption || ''),
        ...user.likes.map((l: any) => l.post.caption || '')
      ];
      
      if (profileItems.join('').trim() === '') return allPosts;

      // Map to format for recommendation engine
      const candidates = allPosts.map((p: any) => ({
        id: p.id,
        content: (p.caption || '') + ' ' + (p.tone || '') + ' ' + (p.type || '')
      }));

      // Get ranked IDs
      await requireAiSlot(context);
      const rankedIds = await rankFeed(profileItems.join(' '), candidates);
      
      // Map back to posts and sort by the ranked IDs order
      return allPosts.sort((a: any, b: any) => {
        const aIndex = rankedIds.indexOf(a.id);
        const bIndex = rankedIds.indexOf(b.id);
        return (aIndex > -1 ? aIndex : 999) - (bIndex > -1 ? bIndex : 999);
      });
    },
    comments: async (_: any, { postId }: { postId: string }) => {
      return await prisma.comment.findMany({
        where: { postId: identifier(postId) },
        orderBy: { createdAt: 'asc' }
      });
    },
    chats: async (_: unknown, { userId }: { userId: string }, context: AuthContext) => {
      if (userId !== await requireUserId(context)) forbidden();
      return await prisma.chat.findMany({
        where: { members: { some: { userId } } },
        include: { members: true, messages: { orderBy: { createdAt: 'desc' }, take: 1 } }
      });
    },

    // AI Queries
    detectFakeNews: async (_: unknown, { content }: { content: string }, context: AuthContext) => {
      content = boundedText(content, 4000);
      await requireAiSlot(context);
      return detectFakeNews(content);
    },
    detectToxicity: async (_: unknown, { text }: { text: string }, context: AuthContext) => {
      text = boundedText(text, 4000);
      await requireAiSlot(context);
      return detectToxicity(text);
    },
    translateText: async (_: unknown, { text, targetLanguage }: { text: string; targetLanguage?: string }, context: AuthContext) => {
      text = boundedText(text, 4000);
      if (targetLanguage && !/^[a-z]{2}_[A-Z]{2}$/.test(targetLanguage)) badInput();
      await requireAiSlot(context);
      return translateText(text, targetLanguage);
    }
  },

  Mutation: {
    createPost: async (_: unknown, args: {
      authorId: string; caption?: string; imageUrl?: string; tone?: string; type?: string; location?: string;
    }, context: AuthContext) => {
      const { authorId, caption, imageUrl, tone, type, location } = args;
      await requireActor(context, authorId);
      if ((caption?.length ?? 0) > 4000 || (tone?.length ?? 0) > 80 ||
          (location?.length ?? 0) > 200 || (imageUrl?.length ?? 0) > 2048 ||
          (imageUrl && !URL.canParse(imageUrl)) || (imageUrl && new URL(imageUrl).protocol !== "https:") ||
          (type && type !== "FEED")) badInput();
      const newPost = await prisma.post.create({
        data: {
          authorId,
          caption,
          imageUrl,
          tone,
          type: type || "FEED",
          location
        }
      });
      return newPost;
    },
    likePost: async (_: unknown, { userId, postId }: { userId: string; postId: string }, context: AuthContext) => {
      await requireActor(context, userId);
      identifier(postId);
      try {
        const like = await prisma.like.create({ data: { userId, postId } });
        void pubsub.publish(`POST_LIKED:${postId}`, { postLiked: like });
        return like;
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
        return prisma.like.findUniqueOrThrow({ where: { userId_postId: { userId, postId } } });
      }
    },
    createComment: async (_: unknown, { authorId, postId, content, parentId }: { authorId: string; postId: string; content: string; parentId?: string }, context: AuthContext) => {
      await requireActor(context, authorId);
      identifier(postId);
      content = boundedText(content, 2000);
      if (parentId && !await prisma.comment.findFirst({ where: { id: identifier(parentId), postId }, select: { id: true } })) badInput();
      // Check toxicity before allowing comment
      await requireAiSlot(context);
      const toxicity = await detectToxicity(content);
      
      const newComment = await prisma.comment.create({
        data: {
          authorId,
          postId,
          content,
          parentId,
          toxicityScore: toxicity.score
        }
      });
      
      pubsub.publish(`COMMENT_ADDED:${postId}`, { commentAdded: newComment });
      return newComment;
    },
    sendMessage: async (_: unknown, { senderId, chatId, content }: { senderId: string; chatId: string; content: string }, context: AuthContext) => {
      const actor = await requireUserId(context);
      if (senderId !== actor) forbidden();
      identifier(chatId);
      content = boundedText(content, 4000);
      const newMessage = await prisma.$transaction(async tx => {
        const member = await tx.chatMember.findFirst({ where: { chatId, userId: actor }, select: { userId: true } });
        if (!member) forbidden();
        return tx.message.create({ data: { senderId: actor, chatId, content } });
      }, { isolationLevel: "Serializable" });

      pubsub.publish(`MESSAGE_SENT:${chatId}`, { messageSent: newMessage });
      return newMessage;
    },
    generateImageCaptionBase64: async (_: unknown, { imageBufferBase64 }: { imageBufferBase64: string }, context: AuthContext) => {
      if (!imageBufferBase64 || imageBufferBase64.length > 1_400_000 ||
          imageBufferBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBufferBase64)) badInput();
      await requireAiSlot(context);
      const buffer = Buffer.from(imageBufferBase64, 'base64');
      return await generateImageCaption(buffer);
    }
  },

  Subscription: {
    messageSent: {
      subscribe: async (parent: unknown, args: { chatId: string }, context: AuthContext, info: GraphQLResolveInfo) => {
        const userId = await requireUserId(context);
        if (!await isChatMember(identifier(args.chatId), userId)) forbidden();

        const subscribe = withFilter(
          () => pubsub.asyncIterableIterator([`MESSAGE_SENT:${args.chatId}`]),
          async (payload) => {
            if (payload?.messageSent?.chatId !== args.chatId) return false;
            return userId === await requireUserId(context) && await isChatMember(args.chatId, userId);
          }
        );
        return subscribe(parent, args, context, info);
      }
    },
    commentAdded: {
      subscribe: async (_: unknown, { postId }: { postId: string }, context: AuthContext) => {
        await requireUserId(context);
        if (!await prisma.post.findUnique({ where: { id: identifier(postId) }, select: { id: true } })) forbidden();
        return pubsub.asyncIterableIterator([`COMMENT_ADDED:${postId}`]);
      }
    },
    postLiked: {
      subscribe: async (_: unknown, { postId }: { postId: string }, context: AuthContext) => {
        await requireUserId(context);
        if (!await prisma.post.findUnique({ where: { id: identifier(postId) }, select: { id: true } })) forbidden();
        return pubsub.asyncIterableIterator([`POST_LIKED:${postId}`]);
      }
    }
  },

  // Field Resolvers
  User: {
    posts: (user: { id: string }) => prisma.post.findMany({ where: { authorId: user.id }, take: 50 }),
  },
  Post: {
    author: async (parent: any) => await prisma.user.findUnique({ where: { id: parent.authorId } }),
    likes: async (parent: any) => await prisma.like.findMany({ where: { postId: parent.id } }),
    comments: async (parent: any) => await prisma.comment.findMany({ where: { postId: parent.id, parentId: null } })
  },
  Comment: {
    author: async (parent: any) => await prisma.user.findUnique({ where: { id: parent.authorId } }),
    post: async (parent: any) => await prisma.post.findUnique({ where: { id: parent.postId } }),
    replies: async (parent: any) => await prisma.comment.findMany({ where: { parentId: parent.id } })
  },
  Message: {
    sender: async (parent: any) => await prisma.user.findUnique({ where: { id: parent.senderId } })
  },
  Chat: {
    messages: async (parent: { id: string }, _: unknown, context: AuthContext) => {
      if (!await isChatMember(parent.id, await requireUserId(context))) forbidden();
      return prisma.message.findMany({ where: { chatId: parent.id }, orderBy: { createdAt: 'asc' } });
    }
  }
};
