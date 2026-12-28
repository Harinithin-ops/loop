import { supabase } from "./supabase";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

function getBaseApiUrl() {
  if (!__DEV__) {
    return "https://loop-ochre-gamma.vercel.app";
  }
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const ip = hostUri.split(":").shift();
    return `http://${ip}:3005`;
  }
  return "http://localhost:3005";
}

// ===================== TYPES =====================
export interface RealUser { id: string; email: string; fullName: string; username: string; avatar: string; bio: string; gmail?: string; }
export interface RealPost { id: string; caption: string; imageUrl: string; authorId: string; authorName: string; authorUsername: string; authorAvatar: string; authorBio: string; createdAt: string; tone?: string; aiTags: string[]; }
export interface RealStory { id: string; mediaUrl: string; userId: string; userName: string; userUsername: string; userAvatar: string; expiresAt: string; createdAt: string; }
export interface RealReel { id: string; videoUrl: string; caption: string; userId: string; userName: string; userUsername: string; userAvatar: string; likesCount: number; createdAt: string; }
export interface RealMessage { id: string; senderId: string; senderName: string; senderAvatar: string; text: string; createdAt: string; isRead: boolean; }
export interface RealNotification { id: string; receiverId: string; senderId: string; senderName: string; senderUsername: string; senderAvatar: string; type: "like_post" | "like_reel" | "comment_post" | "follow_request"; relatedId?: string; content?: string; isRead: boolean; createdAt: string; }
export interface RealChat { connected: boolean; id: string; name: string; username: string; avatar: string; messages: RealMessage[]; unreadCount: number; lastMessageTime: string; }
export interface UserProfile { id: string; email: string; fullName: string; username: string; avatar: string; bio: string; followerCount: number; followingCount: number; postCount: number; gmail?: string; }
export interface FollowRequest { id: string; senderId: string; senderName: string; senderUsername: string; senderAvatar: string; status: "pending" | "accepted" | "rejected"; createdAt: string; }
export type FollowStatus = "none" | "pending" | "accepted" | "following";

// ===================== UUID =====================
function generateUUID(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidUUID = (id: string) => UUID_REGEX.test(id);

// ===================== ASYNC STORAGE HELPERS =====================
const aGet = async (key: string) => { try { return await AsyncStorage.getItem(key); } catch { return null; } };
const aSet = async (key: string, val: string) => { try { await AsyncStorage.setItem(key, val); } catch {} };
const aRemove = async (key: string) => { try { await AsyncStorage.removeItem(key); } catch {} };

const profileCache = new Map<string, { name: string; username: string; avatar: string; bio: string; gmail: string }>();

const getProfile = async (userId: string) => {
  if (profileCache.has(userId)) return profileCache.get(userId)!;
  const localAvatar = await aGet(`loop_profile_avatar_${userId}`);
  const localName = await aGet(`loop_profile_name_${userId}`);
  let dbProfile = null;
  if (isValidUUID(userId)) {
    try {
      const { data } = await supabase.from("profiles").select("id, full_name, username, avatar_url, bio").eq("id", userId).single();
      dbProfile = data;
    } catch {}
  }
  const result = {
    name: localName || dbProfile?.full_name || dbProfile?.username || "Unknown User",
    username: dbProfile?.username || "",
    avatar: localAvatar || dbProfile?.avatar_url || "https://ui-avatars.com/api/?name=User&background=4F6BFF&color=fff",
    bio: dbProfile?.bio || "",
    gmail: "",
  };
  profileCache.set(userId, result);
  return result;
};

// ===================== ACTIVE USER =====================
let cachedActiveUser: RealUser | null = null;

const getStoredActiveUser = async (): Promise<RealUser | null> => {
  const raw = await aGet("loop_active_user");
  return raw ? JSON.parse(raw) : null;
};
const setStoredActiveUser = async (user: RealUser | null) => {
  if (user) await aSet("loop_active_user", JSON.stringify(user));
  else await aRemove("loop_active_user");
};

// ===================== STORAGE UPLOAD =====================
export async function uploadFileToStorage(uri: string, folder: string, mimeType: string): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sign in to upload media.");
  const ext = uri.split(".").pop() || "jpg";
  const fileName = `${session.user.id}/${folder}/${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;
  const formData = new FormData();
  formData.append("file", { uri, name: fileName, type: mimeType } as any);
  const bucket = folder === "stories" ? "story-media" : "media";
  const { data, error } = await supabase.storage.from(bucket).upload(fileName, formData, { contentType: mimeType });
  if (error) throw new Error("Upload failed: " + error.message);
  if (bucket === "story-media") return data.path;
  const { data: urlData } = supabase.storage.from("media").getPublicUrl(data.path);
  return urlData.publicUrl;
}

// ===================== SERVICE =====================

async function getSignedInUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

async function changeFollowRequest(action: string, id: string): Promise<boolean> {
  if (!isValidUUID(id)) return false;
  const byRequest = action === "accept" || action === "reject";
  const { data, error } = await supabase.rpc("loop_change_follow_request", {
    request_action: action,
    request_id: byRequest ? id : null,
    target_user_id: byRequest ? null : id,
  });
  return !error && (!byRequest || !!data);
}

type ChatMessageRow = {
  id: string;
  senderId: string;
  content: string;
  createdAt: string;
  isRead: boolean | null;
  status: "sent" | "delivered" | "read" | null;
};
type ChatListRow = {
  partner_id: string;
  name: string | null;
  username: string | null;
  avatar: string | null;
  connected: boolean;
  unread: number | string;
  latest_at: string | null;
  messages: ChatMessageRow[];
};

export const dbService = {
  async getReactions(type: "post" | "reel", ids: string[]): Promise<Record<string, { count: number; liked: boolean }>> {
    if (ids.length === 0) return {};
    const { data, error } = await supabase.rpc("loop_reaction_counts", { item_type: type, item_ids: ids });
    if (error) throw error;
    return Object.fromEntries((data as { item_id: string; likes: number | string; liked: boolean }[])
      .map(row => [row.item_id, { count: Number(row.likes), liked: row.liked }]));
  },

  async setReaction(type: "post" | "reel", itemId: string, liked: boolean): Promise<void> {
    const userId = await getSignedInUserId();
    if (!userId) throw new Error("Sign in to react.");
    const table = supabase.from(type === "post" ? "post_reactions" : "reel_reactions");
    const { error } = liked
      ? await table.upsert({ item_id: itemId, user_id: userId }, { ignoreDuplicates: true })
      : await table.delete().eq("item_id", itemId).eq("user_id", userId);
    if (error) throw error;
  },

  async getPostComments(postId: string) {
    const { data, error } = await supabase.from("post_comments").select("id, author_id, content, created_at")
      .eq("post_id", postId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50);
    if (error) throw error;
    return Promise.all((data ?? []).reverse().map(async comment => {
      const author = await getProfile(comment.author_id);
      return {
        id: comment.id,
        authorName: author.name,
        authorUsername: author.username,
        authorAvatar: author.avatar,
        text: comment.content,
        createdAt: new Date(comment.created_at).toLocaleString(),
      };
    }));
  },

  async addPostComment(postId: string, content: string): Promise<void> {
    const userId = await getSignedInUserId();
    if (!userId) throw new Error("Sign in to comment.");
    const { error } = await supabase.from("post_comments").insert({ post_id: postId, author_id: userId, content: content.trim() });
    if (error) throw error;
  },

  // AUTH
  async getActiveUser(): Promise<RealUser | null> {
    if (cachedActiveUser) return cachedActiveUser;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const stored = await getStoredActiveUser();
        if (stored && stored.id === session.user.id) {
          cachedActiveUser = stored;
          return stored;
        }
        const profile = await getProfile(session.user.id);
        const { data: contact } = await supabase.rpc("loop_own_contact");
        const userObj: RealUser = {
          id: session.user.id,
          email: session.user.email || "",
          fullName: profile.name !== "Unknown User" ? profile.name : session.user.email?.split("@")[0] || "User",
          username: profile.username || session.user.email?.split("@")[0] || "user",
          avatar: profile.avatar,
          bio: profile.bio || "",
          gmail: typeof contact === "string" ? contact : session.user.email || "",
        };
        await setStoredActiveUser(userObj);
        cachedActiveUser = userObj;
        return userObj;
      }
    } catch {}
    return null;
  },

  async signIn(email: string, password: string) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    cachedActiveUser = null;
    return data;
  },

  async signUp(email: string, password: string, fullName: string, username: string) {
    const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName, username } } });
    if (error) throw error;
    if (data.user) {
      await supabase.from("profiles").upsert({ id: data.user.id, full_name: fullName, username, avatar_url: `https://ui-avatars.com/api/?name=${encodeURIComponent(fullName)}&background=4F6BFF&color=fff`, bio: "" });
    }
    return data;
  },

  async signOut() {
    cachedActiveUser = null;
    await setStoredActiveUser(null);
    profileCache.clear();
    await supabase.auth.signOut();
  },

  async resetPassword(email: string) {
    const { error } = await supabase.auth.resetPasswordForEmail(email);
    if (error) throw error;
  },

  async updateProfile(updates: { full_name?: string; bio?: string; avatar_url?: string; gmail?: string }): Promise<boolean> {
    const user = await this.getActiveUser();
    if (!user) return false;
    const { error } = await supabase.from("profiles").update(updates).eq("id", user.id);
    if (error) return false;
    profileCache.delete(user.id);
    const updatedUser = {
      ...user,
      fullName: updates.full_name ?? user.fullName,
      bio: updates.bio ?? user.bio,
      avatar: updates.avatar_url ?? user.avatar,
      gmail: updates.gmail ?? user.gmail,
    };
    await setStoredActiveUser(updatedUser);
    cachedActiveUser = updatedUser;
    if (updates.avatar_url) await aSet(`loop_profile_avatar_${user.id}`, updates.avatar_url);
    if (updates.full_name) await aSet(`loop_profile_name_${user.id}`, updates.full_name);
    return true;
  },

  // PROFILES
  async getProfileByUsername(username: string): Promise<UserProfile | null> {
    let data = null;
    try {
      if (isValidUUID(username)) {
        const res = await supabase.from("profiles").select("id, full_name, username, avatar_url, bio").eq("id", username).maybeSingle();
        data = res?.data;
      } else {
        const res = await supabase.from("profiles").select("id, full_name, username, avatar_url, bio").ilike("username", username).maybeSingle();
        data = res?.data;
      }
    } catch {}
    if (!data) return null;
    const followerCount = await this.getFollowerCount(data.id);
    const followingCount = await this.getFollowingCount(data.id);
    let postCount = 0;
    try { const r = await supabase.from("posts").select("*", { count: "exact", head: true }).eq("authorId", data.id); postCount = r.count || 0; } catch {}
    return { id: data.id, email: "", fullName: data.full_name || data.username || "User", username: data.username || "", avatar: data.avatar_url || "https://ui-avatars.com/api/?name=User&background=4F6BFF&color=fff", bio: data.bio || "", followerCount, followingCount, postCount, gmail: "" };
  },

  async searchUsers(query: string): Promise<Array<{ id: string; fullName: string; username: string; avatar: string }>> {
    if (!query.trim()) return [];
    const clean = query.toLowerCase().replace("@", "").trim();
    const { data } = await supabase.from("profiles").select("id, full_name, username, avatar_url, bio").or(`username.ilike.%${clean}%,full_name.ilike.%${clean}%`).limit(20);
    return (data || [])
      .filter((p: any) => p.username && p.username.trim().length > 0)
      .map((p: any) => ({ id: p.id, fullName: p.full_name || p.username || "User", username: p.username || "", avatar: p.avatar_url || "https://ui-avatars.com/api/?name=User&background=4F6BFF&color=fff" }));
  },

  // POSTS
  async getPosts(offset = 0): Promise<RealPost[]> {
    const { data, error } = await supabase.from("posts").select("*").order("createdAt", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 23);
    if (error || !data) return [];
    return Promise.all(data.map(async (p: any) => {
      const profile = await getProfile(p.authorId);
      return { id: p.id, caption: p.caption, imageUrl: p.imageUrl, authorId: p.authorId, authorName: profile.name, authorUsername: profile.username, authorAvatar: profile.avatar, authorBio: profile.bio || "", createdAt: new Date(p.createdAt || Date.now()).toLocaleDateString(), tone: p.tone, aiTags: p.aiTags || [] };
    }));
  },

  async getPostsByUserId(userId: string): Promise<RealPost[]> {
    const { data, error } = await supabase.from("posts").select("*").eq("authorId", userId).order("createdAt", { ascending: false });
    if (error || !data) return [];
    const profile = await getProfile(userId);
    return data.map((p: any) => ({ id: p.id, caption: p.caption, imageUrl: p.imageUrl, authorId: p.authorId, authorName: profile.name, authorUsername: profile.username, authorAvatar: profile.avatar, authorBio: profile.bio || "", createdAt: new Date(p.createdAt || Date.now()).toLocaleDateString(), tone: p.tone, aiTags: p.aiTags || [] }));
  },

  async createPost(caption: string, imageUrl: string): Promise<RealPost | null> {
    const user = await this.getActiveUser();
    if (!user) return null;
    const { data, error } = await supabase.from("posts").insert({ id: generateUUID(), caption, imageUrl, authorId: user.id, aiTags: [] }).select().single();
    if (error || !data) return null;
    return { id: data.id, caption: data.caption, imageUrl: data.imageUrl, authorId: user.id, authorName: user.fullName, authorUsername: user.username, authorAvatar: user.avatar, authorBio: user.bio || "", createdAt: new Date().toLocaleDateString(), aiTags: [] };
  },

  async deletePost(postId: string): Promise<boolean> {
    const { data, error } = await supabase.from("posts").delete().eq("id", postId).select("id");
    return !error && !!data?.length;
  },

  // STORIES
  async getStories(userId?: string): Promise<RealStory[]> {
    let query = supabase.from("stories").select("id, mediaUrl, userId, expiresAt, createdAt")
      .gt("expiresAt", new Date().toISOString()).order("createdAt", { ascending: !!userId }).limit(50);
    if (userId) query = query.eq("userId", userId);
    const { data, error } = await query;
    if (error) throw error;
    return Promise.all((data ?? []).map(async story => {
      const profile = await getProfile(story.userId);
      return {
        ...story,
        userName: profile.name,
        userUsername: profile.username,
        userAvatar: profile.avatar,
      };
    }));
  },

  async getStoryMedia(story: RealStory): Promise<string> {
    if (Date.parse(story.expiresAt) <= Date.now()) throw new Error("This story has expired.");
    // Legacy records may still reference public media URLs.
    if (/^https:\/\//i.test(story.mediaUrl)) return story.mediaUrl;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("Sign in to view stories.");
    const response = await fetch(getBaseApiUrl() + "/api/stories/media/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ id: story.id }),
    });
    const result = await response.json();
    if (!response.ok || typeof result.url !== "string") throw new Error(result.error || "Could not load story.");
    return result.url;
  },

  async addStory(mediaUrl: string): Promise<boolean> {
    const userId = await getSignedInUserId();
    if (!userId) return false;
    const { error } = await supabase.from("stories").insert({
      id: generateUUID(), mediaUrl, userId, expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    return !error;
  },

  // REELS
  async getReels(offset = 0): Promise<RealReel[]> {
    const { data, error } = await supabase.from("reels").select("*").order("createdAt", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 11);
    if (error || !data) return [];
    return Promise.all(data.map(async (r: any) => {
      const profile = await getProfile(r.userId);
      return { id: r.id, videoUrl: r.videoUrl, caption: r.caption || "", userId: r.userId, userName: profile.name, userUsername: profile.username, userAvatar: profile.avatar, likesCount: r.likesCount || 0, createdAt: r.createdAt };
    }));
  },

  async getReelsByUserId(userId: string): Promise<RealReel[]> {
    const { data, error } = await supabase.from("reels").select("*").eq("userId", userId).order("createdAt", { ascending: false });
    if (error || !data) return [];
    const profile = await getProfile(userId);
    return data.map((r: any) => ({ id: r.id, videoUrl: r.videoUrl, caption: r.caption || "", userId: r.userId, userName: profile.name, userUsername: profile.username, userAvatar: profile.avatar, likesCount: r.likesCount || 0, createdAt: r.createdAt }));
  },

  async addReel(videoUrl: string, caption: string): Promise<RealReel | null> {
    const user = await this.getActiveUser();
    if (!user) return null;
    const { data, error } = await supabase.from("reels").insert({ id: generateUUID(), videoUrl, caption, userId: user.id }).select().single();
    if (error || !data) return null;
    return { id: data.id, videoUrl, caption, userId: user.id, userName: user.fullName, userUsername: user.username, userAvatar: user.avatar, likesCount: 0, createdAt: data.createdAt || new Date().toISOString() };
  },

  async deleteReel(reelId: string): Promise<boolean> {
    const user = await this.getActiveUser();
    if (!user) return false;
    const { data, error } = await supabase.from("reels").delete().eq("id", reelId).eq("userId", user.id).select("id");
    return !error && !!data?.length;
  },

  // FOLLOW SYSTEM
  async getFollowerCount(userId: string): Promise<number> {
    if (!isValidUUID(userId)) return 0;
    const { data } = await supabase.rpc("loop_follow_counts", { profile_id: userId }).single();
    return Number((data as { followers: number } | null)?.followers ?? 0);
  },

  async getFollowingCount(userId: string): Promise<number> {
    if (!isValidUUID(userId)) return 0;
    const { data } = await supabase.rpc("loop_follow_counts", { profile_id: userId }).single();
    return Number((data as { following: number } | null)?.following ?? 0);
  },

  async getFollowStatus(targetUserId: string): Promise<FollowStatus> {
    const userId = await getSignedInUserId();
    if (!userId || !isValidUUID(targetUserId) || targetUserId === userId) return "none";
    const { data } = await supabase.from("follow_requests").select("status, senderId")
      .or(`and(senderId.eq.${userId},receiverId.eq.${targetUserId}),and(senderId.eq.${targetUserId},receiverId.eq.${userId})`);
    if (data?.some(request => request.status === "accepted")) return "following";
    return data?.some(request => request.senderId === userId && request.status === "pending") ? "pending" : "none";
  },

  async sendFollowRequest(targetUserId: string): Promise<boolean> {
    return changeFollowRequest("send", targetUserId);
  },

  async cancelFollowRequest(targetUserId: string): Promise<boolean> {
    return changeFollowRequest("cancel", targetUserId);
  },

  async unfollowUser(targetUserId: string): Promise<boolean> {
    return changeFollowRequest("unfollow", targetUserId);
  },

  async acceptFollowRequest(requestId: string): Promise<boolean> {
    return changeFollowRequest("accept", requestId);
  },

  async rejectFollowRequest(requestId: string): Promise<boolean> {
    return changeFollowRequest("reject", requestId);
  },

  async getIncomingRequests(): Promise<FollowRequest[]> {
    const userId = await getSignedInUserId();
    if (!userId) return [];
    const { data } = await supabase.from("follow_requests").select("id, senderId, status, createdAt")
      .eq("receiverId", userId).eq("status", "pending").order("createdAt", { ascending: false });
    return Promise.all((data ?? []).map(async request => {
      const profile = await getProfile(request.senderId);
      return {
        id: request.id,
        senderId: request.senderId,
        senderName: profile.name,
        senderUsername: profile.username,
        senderAvatar: profile.avatar,
        status: request.status,
        createdAt: request.createdAt,
      };
    }));
  },

  async getChats(openPartner?: string): Promise<RealChat[]> {
    const user = await this.getActiveUser();
    if (!user || user.id !== await getSignedInUserId()) return [];
    const { data, error } = await supabase.rpc("loop_chat_list", { open_partner: openPartner ?? null });
    if (error) throw error;
    const mapMessage = (message: ChatMessageRow, partner: { name: string; avatar: string }): RealMessage => ({
      id: message.id,
      senderId: message.senderId,
      senderName: message.senderId === user.id ? user.fullName : partner.name,
      senderAvatar: message.senderId === user.id ? user.avatar : partner.avatar,
      text: message.content,
      createdAt: message.createdAt,
      isRead: message.isRead ?? false,
    });
    return (data as ChatListRow[]).map(row => {
      const partner = { name: row.name || row.username || "User", avatar: row.avatar || "" };
      return {
        ...partner,
        id: row.partner_id,
        username: row.username || "",
        connected: row.connected,
        messages: row.messages.map(message => mapMessage(message, partner)),
        unreadCount: Number(row.unread),
        lastMessageTime: row.latest_at || "",
      };
    });
  },

  async getOlderMessages(chat: RealChat, cursor: RealMessage): Promise<RealMessage[]> {
    const user = await this.getActiveUser();
    if (!user || user.id !== await getSignedInUserId()) return [];
    const { data, error } = await supabase.rpc("loop_conversation_page", {
      partner_id: chat.id, before_time: cursor.createdAt, before_id: cursor.id,
    });
    if (error) throw error;
    const mapMessage = (message: ChatMessageRow, partner: { name: string; avatar: string }): RealMessage => ({
      id: message.id,
      senderId: message.senderId,
      senderName: message.senderId === user.id ? user.fullName : partner.name,
      senderAvatar: message.senderId === user.id ? user.avatar : partner.avatar,
      text: message.content,
      createdAt: message.createdAt,
      isRead: message.isRead ?? false,
    });
    return (data as ChatMessageRow[]).reverse().map(message => mapMessage(message, chat));
  },

  async markVisibleMessages(messages: RealMessage[]): Promise<void> {
    const ids = messages.filter(message => !message.isRead).map(message => message.id).filter(isValidUUID);
    for (let start = 0; start < ids.length; start += 50) {
      const { error } = await supabase.rpc("loop_read_visible_messages", { message_ids: ids.slice(start, start + 50) });
      if (error) throw error;
    }
  },

  async sendMessage(receiverId: string, content: string): Promise<boolean> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || !isValidUUID(receiverId)) return false;
    try {
      const response = await fetch(getBaseApiUrl() + "/api/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "send", receiverId, content: content }),
      });
      if (!response.ok) return false;
      return true;
    } catch {
      return false;
    }
  },

  // NOTIFICATIONS
  async getNotifications(): Promise<RealNotification[]> {
    const user = await this.getActiveUser();
    if (!user) return [];
    try {
      const { data } = await supabase.from("notifications").select("*").eq("receiverId", user.id).order("createdAt", { ascending: false }).limit(30);
      return (data || []).map((n: any) => ({ id: n.id, receiverId: n.receiver_id, senderId: n.sender_id, senderName: n.senderName || "Someone", senderUsername: n.senderUsername || "", senderAvatar: n.senderAvatar || "https://ui-avatars.com/api/?name=User&background=4F6BFF&color=fff", type: n.type, relatedId: n.related_id, content: n.content, isRead: n.is_read, createdAt: n.created_at }));
    } catch { return []; }
  },

  async markNotificationsRead(): Promise<void> {
    const user = await this.getActiveUser();
    if (!user) return;
    try { await supabase.from("notifications").update({ is_read: true }).eq("receiverId", user.id).eq("isRead", false); } catch {}
  },

  async getUnreadNotificationCount(): Promise<number> {
    const user = await this.getActiveUser();
    if (!user) return 0;
    try {
      const { count } = await supabase.from("notifications").select("*", { count: "exact", head: true }).eq("receiverId", user.id).eq("isRead", false);
      return count || 0;
    } catch { return 0; }
  },
};
