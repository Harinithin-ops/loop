import { supabase } from "./supabase";

// Helper to construct API URLs. When running inside the Capacitor Android/iOS WebView environment
// with a static (offline) build, relative URLs fail since there is no local Next.js API server.
// This helper detects that scenario and prefixes the deployed Vercel URL.
const VERCEL_DEPLOYMENT = "https://loop-ochre-gamma.vercel.app";

function getApiUrl(path: string): string {
  let normalizedPath = path;
  if (typeof window === "undefined") return normalizedPath;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  // Already on the Vercel deployment — relative paths work fine
  if (host.includes("vercel.app") || host.includes("loop-ochre-gamma")) return normalizedPath;
  // Detect Capacitor/static environments where there is no API server (e.g. packaged mobile builds)
  const isOfflineWebView =
    !window.location.port &&
    (proto === "capacitor:" ||
     proto === "file:" ||
     (typeof (window as any).Capacitor !== "undefined") ||
     (proto === "http:" && host === "localhost"));
  if (isOfflineWebView) {
    return `${VERCEL_DEPLOYMENT}${normalizedPath}`;
  }
  return normalizedPath;
}

function generateUUID(): string {
  if (typeof window !== "undefined" && window.crypto && window.crypto.randomUUID) {
    return window.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ===================== TYPES =====================

export interface RealUser {
  id: string;
  email: string;
  fullName: string;
  username: string;
  avatar: string;
  bio: string;
  gmail?: string;
}

export interface RealPost {
  id: string;
  caption: string;
  imageUrl: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  authorBio: string;
  createdAt: string;
  tone?: string;
  aiTags: string[];
}

export interface RealStory {
  id: string;
  mediaUrl: string;
  userId: string;
  userName: string;
  userUsername: string;
  userAvatar: string;
  expiresAt: string;
  createdAt: string;
}

export interface RealReel {
  id: string;
  videoUrl: string;
  caption: string;
  userId: string;
  userName: string;
  userUsername: string;
  userAvatar: string;
  likesCount: number;
  createdAt: string;
}

export type MessageStatus = "sending" | "sent" | "delivered" | "read";

export interface RealMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  text: string;
  createdAt: string;
  isRead: boolean;
  status: MessageStatus;
}

export interface RealNotification {
  id: string;
  receiverId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  type: "like_post" | "like_reel" | "comment_post" | "follow_request";
  relatedId?: string;
  content?: string;
  isRead: boolean;
  createdAt: string;
}

export interface RealChat {
  id: string;
  name: string;
  username: string;
  avatar: string;
  messages: RealMessage[];
  unreadCount: number;
  lastMessageTime: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  username: string;
  avatar: string;
  bio: string;
  followerCount: number;
  followingCount: number;
  postCount: number;
  gmail?: string;
}

export interface FollowRequest {
  id: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: string;
}

export type FollowStatus = "none" | "pending" | "accepted" | "following";

// ===================== HELPERS =====================

export const DEMO_PROFILES: any[] = [];

// UUID validation helper — prevents Postgres "invalid input syntax for type uuid" (HTTP 400) errors
// when sim/demo IDs are used in Supabase queries on UUID-typed columns
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isValidUUID = (id: string): boolean => UUID_REGEX.test(id);

export const getLocalStories = (): RealStory[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem("loop_local_stories") ||
                localStorage.getItem("loop_local_stories");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

export const saveLocalStories = (stories: RealStory[]) => {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem("loop_local_stories", JSON.stringify(stories));
    localStorage.setItem("loop_local_stories", JSON.stringify(stories));
    window.dispatchEvent(new Event("loop_feed_refresh"));
  } catch {}
};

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

export const profileCache = new Map<string, { name: string; username: string; avatar: string; bio: string; gmail: string }>();

// Local active user storage cache helpers
const getStoredActiveUser = (): RealUser | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("loop_active_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const setStoredActiveUser = (user: RealUser | null) => {
  if (typeof window === "undefined") return;
  try {
    if (user) {
      localStorage.setItem("loop_active_user", JSON.stringify(user));
    } else {
      localStorage.removeItem("loop_active_user");
    }
  } catch {}
};

const getProfile = async (userId: string) => {
  if (profileCache.has(userId)) {
    return profileCache.get(userId)!;
  }

  // Check localStorage for a cached copy of the profile (optimistic UI update fallback)
  let localAvatar = null;
  let localName = null;
  let localBio = null;
  let localGmail = null;
  if (typeof window !== "undefined") {
    try {
      localAvatar = localStorage.getItem(`loop_profile_avatar_${userId}`);
      localName = localStorage.getItem(`loop_profile_name_${userId}`);
      localBio = localStorage.getItem(`loop_profile_bio_${userId}`);
      localGmail = localStorage.getItem(`loop_profile_gmail_${userId}`);
    } catch {}
  }

  // Skip Supabase query entirely for non-UUID IDs to prevent HTTP 400
  // (Postgres rejects non-UUID strings in UUID-typed columns)
  let dbProfile = null;
  if (isValidUUID(userId)) {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .single();
      if (error) {
        console.warn("Supabase profiles single select error:", error.message);
      }
      dbProfile = data;
    } catch (e) {
      console.warn("Could not query profile from Supabase:", e);
    }
  }

  const result = {
    name: localName || dbProfile?.full_name || dbProfile?.username || "Unknown User",
    username: dbProfile?.username || "",
    avatar: localAvatar || dbProfile?.avatar_url || "/images/avatar_marcus_1779191788520.png",
    bio: localBio || dbProfile?.bio || "",
    gmail: localGmail || dbProfile?.gmail || "",
  };

  profileCache.set(userId, result);
  return result;
};

// ===================== SERVICE =====================

// Upload a file to Supabase Storage and return its public URL
async function uploadFileToStorage(file: File, folder: string): Promise<string> {
  const ext = file.name.split(".").pop() || "png";
  const fileName = `${folder}/${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;

  const { data, error } = await supabase.storage
    .from("media")
    .upload(fileName, file, { cacheControl: "3600", upsert: false });

  if (error) throw new Error("Upload failed: " + error.message);

  const { data: urlData } = supabase.storage.from("media").getPublicUrl(data.path);
  return urlData.publicUrl;
}

export { uploadFileToStorage };

// In-memory cache to prevent high-frequency Supabase queries and connection rate-limiting
let cachedActiveUser: RealUser | null = null;

const profilesEnsured = new Set<string>();

if (typeof window !== "undefined") {
  // Bust the caches instantly when auth state changes (e.g. login, logout, password reset)
  supabase.auth.onAuthStateChange(() => {
    cachedActiveUser = null;
    setStoredActiveUser(null);
    profilesEnsured.clear();
  });
}

export const dbService = {
  // =================== AUTH ===================

  async ensureProfileExists(user: RealUser): Promise<void> {
    if (profilesEnsured.has(user.id)) return;
    try {
      const { data: existing } = await supabase
        .from("profiles")
        .select("id")
        .eq("id", user.id)
        .maybeSingle();

      if (!existing) {
        await supabase.from("profiles").insert({
          id: user.id,
          full_name: user.fullName,
          username: user.username,
          avatar_url: user.avatar,
          bio: user.bio || "Demo User Bio",
          gmail: user.gmail || user.email
        });
      }
      profilesEnsured.add(user.id);
    } catch (e) {
      console.warn("ensureProfileExists failed:", e);
    }
  },

  async syncActiveUserInBackground(userId: string, email?: string) {
    try {
      const profile = await getProfile(userId);
      const userObj = {
        id: userId,
        email: email || "",
        fullName: (!profile.name || profile.name === "Unknown User") ? "Real User" : profile.name,
        username: profile.username || "real_user",
        avatar: profile.avatar || "/images/avatar_marcus_1779191788520.png",
        bio: profile.bio || "Active User Bio",
        gmail: profile.gmail || email || "",
      };
      setStoredActiveUser(userObj);
      cachedActiveUser = userObj;
    } catch {}
  },

  async getActiveUser(): Promise<RealUser | null> {
    if (cachedActiveUser) return cachedActiveUser;

    // FAST PATH: Return stored user immediately if available, then sync in background.
    // This prevents the app from hanging if getSession is slow (e.g., on resume from background).
    const stored = getStoredActiveUser();

    try {
      // Wrap getSession with a timeout to prevent infinite blocking
      let session: any = null;
      try {
        const sessionResult = await Promise.race([
          supabase.auth.getSession(),
          new Promise<null>((resolve) => setTimeout(() => {
            console.warn("[Loop] getSession timed out after 6s, using cached user");
            resolve(null);
          }, 6000))
        ]);
        if (sessionResult && typeof sessionResult === "object" && "data" in sessionResult) {
          session = (sessionResult as any).data?.session;
        }
      } catch (sessionErr) {
        console.warn("[Loop] getSession error:", sessionErr);
      }

      if (session?.user) {
        // If we have a stored user matching the session, return it immediately
        if (stored && stored.id === session.user.id) {
          cachedActiveUser = stored;
          // Trigger silent background sync to ensure it matches the database
          this.syncActiveUserInBackground(session.user.id, session.user.email);

          // Proactively refresh token if near expiry
          const expiresAt = session.expires_at;
          if (expiresAt) {
            const expiresInMs = expiresAt * 1000 - Date.now();
            if (expiresInMs < 5 * 60 * 1000) {
              supabase.auth.refreshSession().catch((err: any) => {
                console.warn("[Loop] Token refresh failed:", err);
              });
            }
          }

          return stored;
        }

        const profile = await getProfile(session.user.id);
        const userObj = {
          id: session.user.id,
          email: session.user.email || "",
          fullName: (!profile.name || profile.name === "Unknown User") 
            ? (session.user.user_metadata?.full_name || session.user.email?.split("@")[0].toUpperCase() || "Real User") 
            : profile.name,
          username: profile.username || session.user.user_metadata?.username || session.user.email?.split("@")[0] || "real_user",
          avatar: profile.avatar || "/images/avatar_marcus_1779191788520.png",
          bio: profile.bio || "Active User Bio",
          gmail: profile.gmail || session.user.email || "",
        };
        await this.ensureProfileExists(userObj);
        setStoredActiveUser(userObj);
        cachedActiveUser = userObj;
        return userObj;
      } else if (!stored) {
        // No session AND no stored user — user is truly not logged in
        setStoredActiveUser(null);
      }
    } catch (e) {
      console.warn("Auth session check failed:", e);
    }

    // FALLBACK: If getSession failed/timed out but we have a stored user, return it
    // This prevents the app from showing "not logged in" after a background/foreground cycle
    if (stored) {
      cachedActiveUser = stored;
      return stored;
    }

    return null;
  },

  // =================== PROFILES ===================

  async getAllProfiles() {
    let list: any[] = [];
    try {
      const { data } = await supabase.from("profiles").select("*");
      if (data) list = data;
    } catch (e) {
      console.warn("Supabase getAllProfiles failed:", e);
    }

    return list;
  },

  async getProfileByUsername(username: string): Promise<UserProfile | null> {
    let profileData = null;
    try {
      if (isValidUUID(username)) {
        const { data } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", username)
          .single();
        profileData = data;
      } else {
        const { data } = await supabase
          .from("profiles")
          .select("*")
          .ilike("username", username)
          .maybeSingle();
        profileData = data;
      }
    } catch (e) {
      console.warn("Could not query profile by username from Supabase:", e);
    }

    if (!profileData) {
      return null;
    }

    const followerCount = await this.getFollowerCount(profileData.id);
    const followingCount = await this.getFollowingCount(profileData.id);

    let postCount = 0;
    if (isValidUUID(profileData.id)) {
      try {
        const { count } = await supabase
          .from("posts")
          .select("*", { count: "exact", head: true })
          .eq("authorId", profileData.id);
        postCount = count || 0;
      } catch {}
    }

    return {
      id: profileData.id,
      email: profileData.gmail || profileData.email || "",
      fullName: profileData.full_name || profileData.username || "User",
      username: profileData.username || "",
      avatar: profileData.avatar_url || "/images/avatar_marcus_1779191788520.png",
      bio: profileData.bio || "",
      followerCount,
      followingCount,
      postCount,
      gmail: profileData.gmail || "",
    };
  },

  async getProfileById(userId: string): Promise<UserProfile | null> {
    let profileData = null;
    if (isValidUUID(userId)) {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", userId)
          .single();
        profileData = data;
      } catch (e) {
        console.warn("Could not query profile by ID from Supabase:", e);
      }
    }

    if (!profileData) {
      return null;
    }

    const followerCount = await this.getFollowerCount(profileData.id);
    const followingCount = await this.getFollowingCount(profileData.id);

    let postCount = 0;
    if (isValidUUID(profileData.id)) {
      try {
        const { count } = await supabase
          .from("posts")
          .select("*", { count: "exact", head: true })
          .eq("authorId", profileData.id);
        postCount = count || 0;
      } catch {}
    }

    return {
      id: profileData.id,
      email: profileData.email || "",
      fullName: profileData.full_name || profileData.username || "User",
      username: profileData.username || "",
      avatar: profileData.avatar_url || "/images/avatar_marcus_1779191788520.png",
      bio: profileData.bio || "",
      followerCount,
      followingCount,
      postCount,
    };
  },

  // =================== USERNAME ===================

  async checkUsernameAvailable(
    username: string,
    excludeUserId?: string
  ): Promise<boolean> {
    let query = supabase
      .from("profiles")
      .select("id")
      .eq("username", username);

    if (excludeUserId) {
      query = query.neq("id", excludeUserId);
    }

    const { data } = await query;
    return !data || data.length === 0;
  },

  async updateUsername(newUsername: string): Promise<{ success: boolean; error?: string }> {
    const user = await this.getActiveUser();
    if (!user) return { success: false, error: "Not authenticated" };

    // Validate format
    const cleaned = newUsername.toLowerCase().replace(/\s/g, "");
    if (cleaned.length < 3)
      return { success: false, error: "Username must be at least 3 characters" };
    if (!/^[a-z0-9._]+$/.test(cleaned))
      return {
        success: false,
        error: "Only lowercase letters, numbers, dots and underscores allowed",
      };

    // Check availability
    const available = await this.checkUsernameAvailable(cleaned, user.id);
    if (!available) return { success: false, error: "Username already taken" };

    const { error } = await supabase
      .from("profiles")
      .update({ username: cleaned })
      .eq("id", user.id);

    if (error) return { success: false, error: error.message };
    
    // Invalidate cachedActiveUser memory cache
    cachedActiveUser = null;
    return { success: true };
  },

  async updateProfile(updates: {
    full_name?: string;
    bio?: string;
    avatar_url?: string;
    gmail?: string;
  }): Promise<boolean> {
    const user = await this.getActiveUser();
    if (!user) return false;

    const { error } = await supabase
      .from("profiles")
      .update(updates)
      .eq("id", user.id);

    if (error) {
      console.error("Supabase updateProfile error:", error);
      return false;
    }

    // Bust the in-memory cache
    profileCache.delete(user.id);

    // Save and cache to localStorage to ensure instant optimistic updates across pages
    const updatedUser = {
      ...user,
      fullName: updates.full_name !== undefined ? updates.full_name : user.fullName,
      bio: updates.bio !== undefined ? updates.bio : user.bio,
      avatar: updates.avatar_url !== undefined ? updates.avatar_url : user.avatar,
      gmail: updates.gmail !== undefined ? updates.gmail : user.gmail,
    };
    setStoredActiveUser(updatedUser);
    cachedActiveUser = updatedUser;

    if (typeof window !== "undefined") {
      try {
        if (updates.avatar_url !== undefined) localStorage.setItem(`loop_profile_avatar_${user.id}`, updates.avatar_url);
        if (updates.full_name !== undefined) localStorage.setItem(`loop_profile_name_${user.id}`, updates.full_name);
        if (updates.bio !== undefined) localStorage.setItem(`loop_profile_bio_${user.id}`, updates.bio);
        if (updates.gmail !== undefined) localStorage.setItem(`loop_profile_gmail_${user.id}`, updates.gmail);
      } catch {}
    }

    return true;
  },

  // =================== SEARCH ===================

  async searchUsers(
    query: string
  ): Promise<
    Array<{
      id: string;
      fullName: string;
      username: string;
      avatar: string;
    }>
  > {
    if (!query.trim()) return [];

    const cleanQuery = query.toLowerCase().replace("@", "").trim();

    // 1. Fetch exact match by username
    const { data: exactMatch } = await supabase
      .from("profiles")
      .select("*")
      .eq("username", cleanQuery)
      .maybeSingle();

    // 2. Fetch partial matches by username or full name
    const { data: partialMatches } = await supabase
      .from("profiles")
      .select("*")
      .or(`username.ilike.%${cleanQuery}%,full_name.ilike.%${cleanQuery}%`)
      .limit(20);

    // 3. Combine results in a Map to prevent duplicates
    const combinedMap = new Map<string, any>();

    if (exactMatch) {
      combinedMap.set(exactMatch.id, exactMatch);
    }

    if (partialMatches) {
      partialMatches.forEach((p) => {
        if (!combinedMap.has(p.id)) {
          combinedMap.set(p.id, p);
        }
      });
    }

    const mergedList = Array.from(combinedMap.values());

    // 4. Map and sort so that exact username match is always #1, followed by prefix username matches
    return mergedList
      .map((p: any) => ({
        id: p.id,
        fullName: p.full_name || p.username || "User",
        username: p.username || "",
        avatar: p.avatar_url || "/images/avatar_marcus_1779191788520.png",
      }))
      .sort((a, b) => {
        const aExact = a.username.toLowerCase() === cleanQuery;
        const bExact = b.username.toLowerCase() === cleanQuery;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        const aStarts = a.username.toLowerCase().startsWith(cleanQuery);
        const bStarts = b.username.toLowerCase().startsWith(cleanQuery);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;

        return 0;
      });
  },

  // =================== POSTS ===================

  async getPosts(): Promise<RealPost[]> {
    const { data, error } = await supabase
      .from("posts")
      .select("*")
      .order("createdAt", { ascending: false });

    if (error || !data) return [];

    // Pre-batch missing profiles to optimize DB requests
    const authorIds = Array.from(new Set(data.map((p: any) => p.authorId)));
    const missingIds = authorIds.filter((id) => !profileCache.has(id));
    if (missingIds.length > 0) {
      try {
        const { data: dbProfiles } = await supabase
          .from("profiles")
          .select("*")
          .in("id", missingIds);
        if (dbProfiles) {
          dbProfiles.forEach((p: any) => {
            profileCache.set(p.id, {
              name: p.full_name || p.username || "Unknown User",
              username: p.username || "",
              avatar: p.avatar_url || "/images/avatar_marcus_1779191788520.png",
              bio: p.bio || "",
              gmail: p.gmail || "",
            });
          });
        }
      } catch (e) {
        console.warn("Batch profile prefetch error:", e);
      }
    }

    return Promise.all(
      data.map(async (p: any) => {
        const profile = await getProfile(p.authorId);
        return {
          id: p.id,
          caption: p.caption,
          imageUrl: p.imageUrl,
          authorId: p.authorId,
          authorName: profile.name,
          authorUsername: profile.username,
          authorAvatar: profile.avatar,
          authorBio: profile.bio || "",
          createdAt: new Date(p.createdAt || Date.now()).toLocaleDateString(),
          tone: p.tone,
          aiTags: p.aiTags || [],
        };
      })
    );
  },

  async getPostsByUserId(userId: string): Promise<RealPost[]> {
    const { data, error } = await supabase
      .from("posts")
      .select("*")
      .eq("authorId", userId)
      .order("createdAt", { ascending: false });

    if (error || !data) return [];

    const profile = await getProfile(userId);
    return data.map((p: any) => ({
      id: p.id,
      caption: p.caption,
      imageUrl: p.imageUrl,
      authorId: p.authorId,
      authorName: profile.name,
      authorUsername: profile.username,
      authorAvatar: profile.avatar,
      authorBio: profile.bio || "",
      createdAt: new Date(p.createdAt || Date.now()).toLocaleDateString(),
      tone: p.tone,
      aiTags: p.aiTags || [],
    }));
  },

  async createPost(
    caption: string,
    imageUrl: string,
    tone?: string,
    aiTags: string[] = []
  ): Promise<RealPost | null> {
    const user = await this.getActiveUser();
    if (!user) return null;

    const { data, error } = await supabase
      .from("posts")
      .insert({ id: generateUUID(), caption, imageUrl, tone, aiTags, authorId: user.id })
      .select()
      .single();

    if (error) {
      console.error("Supabase createPost error:", error);
      return null;
    }
    if (!data) return null;

    return {
      id: data.id,
      caption: data.caption,
      imageUrl: data.imageUrl,
      authorId: user.id,
      authorName: user.fullName,
      authorUsername: user.username,
      authorAvatar: user.avatar,
      authorBio: user.bio || "",
      createdAt: new Date(data.createdAt || Date.now()).toLocaleDateString(),
      tone: data.tone,
      aiTags: data.aiTags || [],
    };
  },

  async updatePost(postId: string, caption: string): Promise<boolean> {
    const { error } = await supabase
      .from("posts")
      .update({ caption })
      .eq("id", postId);
    return !error;
  },

  async deletePost(postId: string): Promise<boolean> {
    const { error } = await supabase
      .from("posts")
      .delete()
      .eq("id", postId);
    if (error) {
      console.error("Supabase deletePost error:", error);
      return false;
    }
    return true;
  },

  // =================== STORIES ===================

  async getStories(): Promise<RealStory[]> {
    let dbStories: any[] = [];
    try {
      const { data, error } = await supabase
        .from("stories")
        .select("*")
        .gt("expiresAt", new Date().toISOString())
        .order("createdAt", { ascending: false });

      if (data && !error) {
        dbStories = data;
      }
    } catch (e) {
      console.warn("Supabase getStories failed, using localStorage cache fallback:", e);
    }

    // Pre-batch missing profiles to optimize DB requests
    const userIds = Array.from(new Set(dbStories.map((s: any) => s.userId)));
    const missingIds = userIds.filter((id) => !profileCache.has(id));
    if (missingIds.length > 0) {
      try {
        const { data: dbProfiles } = await supabase
          .from("profiles")
          .select("*")
          .in("id", missingIds);
        if (dbProfiles) {
          dbProfiles.forEach((p: any) => {
            profileCache.set(p.id, {
              name: p.full_name || p.username || "Unknown User",
              username: p.username || "",
              avatar: p.avatar_url || "/images/avatar_marcus_1779191788520.png",
              bio: p.bio || "",
              gmail: p.gmail || "",
            });
          });
        }
      } catch (e) {
        console.warn("Batch profile prefetch error:", e);
      }
    }

    const mappedDbStories = await Promise.all(
      dbStories.map(async (s: any) => {
        const profile = await getProfile(s.userId);
        return {
          id: s.id,
          mediaUrl: s.mediaUrl,
          userId: s.userId,
          userName: profile.name,
          userUsername: profile.username,
          userAvatar: profile.avatar,
          expiresAt: s.expiresAt,
          createdAt: s.createdAt,
        };
      })
    );

    // Merge database stories with local stories, ensuring no duplicates by ID
    const localStories = getLocalStories();
    const allStories = [...localStories];
    const seenIds = new Set(allStories.map((s) => s.id));
    
    for (const s of mappedDbStories) {
      if (!seenIds.has(s.id)) {
        allStories.push(s);
        seenIds.add(s.id);
      }
    }

    // Filter out expired stories (older than 24 hours) from display
    const nowTime = new Date().getTime();
    const activeStories = allStories.filter((s) => new Date(s.expiresAt).getTime() > nowTime);

    // Sort by createdAt descending
    return activeStories.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  async getStoriesByUserId(userId: string): Promise<RealStory[]> {
    let dbStories: any[] = [];
    try {
      const { data, error } = await supabase
        .from("stories")
        .select("*")
        .eq("userId", userId)
        .gt("expiresAt", new Date().toISOString())
        .order("createdAt", { ascending: true });

      if (data && !error) {
        dbStories = data;
      }
    } catch (e) {
      console.warn("Supabase getStoriesByUserId failed, using fallback:", e);
    }

    const profile = await getProfile(userId);
    const mapped = dbStories.map((s: any) => ({
      id: s.id,
      mediaUrl: s.mediaUrl,
      userId: s.userId,
      userName: profile.name,
      userUsername: profile.username,
      userAvatar: profile.avatar,
      expiresAt: s.expiresAt,
      createdAt: s.createdAt,
    }));

    const localStories = getLocalStories().filter((s) => s.userId === userId);
    const allStories = [...localStories];
    const seenIds = new Set(allStories.map((s) => s.id));

    for (const s of mapped) {
      if (!seenIds.has(s.id)) {
        allStories.push(s);
        seenIds.add(s.id);
      }
    }

    const nowTime = new Date().getTime();
    const activeStories = allStories.filter((s) => new Date(s.expiresAt).getTime() > nowTime);

    return activeStories.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  },

  async addStory(mediaUrl: string): Promise<RealStory | null> {
    const user = await this.getActiveUser();
    if (!user) return null;

    const expiresAt = new Date(Date.now() + 86400000).toISOString();
    const newStoryId = generateUUID();

    const localStory: RealStory = {
      id: newStoryId,
      mediaUrl,
      userId: user.id,
      userName: user.fullName,
      userUsername: user.username,
      userAvatar: user.avatar,
      expiresAt,
      createdAt: new Date().toISOString(),
    };

    // Save to local cache first
    const currentLocal = getLocalStories();
    saveLocalStories([localStory, ...currentLocal]);

    // Try to save to database silently in the background
    try {
      const { error } = await supabase
        .from("stories")
        .insert({ id: newStoryId, mediaUrl, userId: user.id, expiresAt });

      if (error) {
        console.warn("Supabase addStory warning (using localStorage fallback):", error.message);
      }
    } catch (e) {
      console.warn("Supabase addStory failed silently, using localStorage fallback:", e);
    }

    return localStory;
  },

  async deleteStory(storyId: string): Promise<boolean> {
    // 1. Delete from local cache
    const currentLocal = getLocalStories();
    saveLocalStories(currentLocal.filter((s) => s.id !== storyId));

    // 2. Delete from Supabase
    try {
      const { error } = await supabase
        .from("stories")
        .delete()
        .eq("id", storyId);
      if (error) {
        console.error("Supabase deleteStory error:", error);
      }
    } catch (e) {
      console.error("Supabase deleteStory exception:", e);
    }
    return true;
  },

  // =================== REELS ===================

  async getReels(): Promise<RealReel[]> {
    const { data, error } = await supabase
      .from("reels")
      .select("*")
      .order("createdAt", { ascending: false });

    if (error || !data) return [];

    // Pre-batch missing profiles to optimize DB requests
    const userIds = Array.from(new Set(data.map((r: any) => r.userId)));
    const missingIds = userIds.filter((id) => !profileCache.has(id));
    if (missingIds.length > 0) {
      try {
        const { data: dbProfiles } = await supabase
          .from("profiles")
          .select("*")
          .in("id", missingIds);
        if (dbProfiles) {
          dbProfiles.forEach((p: any) => {
            profileCache.set(p.id, {
              name: p.full_name || p.username || "Unknown User",
              username: p.username || "",
              avatar: p.avatar_url || "/images/avatar_marcus_1779191788520.png",
              bio: p.bio || "",
              gmail: p.gmail || "",
            });
          });
        }
      } catch (e) {
        console.warn("Batch profile prefetch error:", e);
      }
    }

    return Promise.all(
      data.map(async (r: any) => {
        const profile = await getProfile(r.userId);
        return {
          id: r.id,
          videoUrl: r.videoUrl,
          caption: r.caption || "",
          userId: r.userId,
          userName: profile.name,
          userUsername: profile.username,
          userAvatar: profile.avatar,
          likesCount: r.likesCount || 0,
          createdAt: r.createdAt,
        };
      })
    );
  },

  async getReelsByUserId(userId: string): Promise<RealReel[]> {
    const { data, error } = await supabase
      .from("reels")
      .select("*")
      .eq("userId", userId)
      .order("createdAt", { ascending: false });

    if (error || !data) return [];

    const profile = await getProfile(userId);
    return data.map((r: any) => ({
      id: r.id,
      videoUrl: r.videoUrl,
      caption: r.caption || "",
      userId: r.userId,
      userName: profile.name,
      userUsername: profile.username,
      userAvatar: profile.avatar,
      likesCount: r.likesCount || 0,
      createdAt: r.createdAt,
    }));
  },

  async addReel(videoUrl: string, caption: string): Promise<RealReel | null> {
    const user = await this.getActiveUser();
    if (!user) return null;

    const { data, error } = await supabase
      .from("reels")
      .insert({ id: generateUUID(), videoUrl, caption, userId: user.id })
      .select()
      .single();

    if (error) {
      console.error("Supabase addReel error:", error);
      return null;
    }
    if (!data) return null;

    return {
      id: data.id,
      videoUrl: data.videoUrl,
      caption: data.caption,
      userId: user.id,
      userName: user.fullName,
      userUsername: user.username,
      userAvatar: user.avatar,
      likesCount: 0,
      createdAt: data.createdAt || new Date().toISOString(),
    };
  },

  async deleteReel(reelId: string): Promise<boolean> {
    const user = await this.getActiveUser();
    if (!user) return false;

    const { error } = await supabase
      .from("reels")
      .delete()
      .eq("id", reelId)
      .eq("userId", user.id);

    if (error) {
      console.error("Supabase deleteReel error:", error);
      return false;
    }
    return true;
  },

  // =================== FOLLOW REQUEST SYSTEM ===================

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

  async getConnectedUserIds(userId: string): Promise<string[]> {
    if (userId !== await getSignedInUserId()) return [];
    const { data } = await supabase.from("follow_requests").select("senderId, receiverId")
      .or(`senderId.eq.${userId},receiverId.eq.${userId}`).eq("status", "accepted");
    return [...new Set((data ?? []).map(request => request.senderId === userId ? request.receiverId : request.senderId))];
  },

  // Legacy compatibility
  async toggleFollow(followingId: string): Promise<boolean> {
    const status = await this.getFollowStatus(followingId);
    if (status === "following") {
      await this.unfollowUser(followingId);
      return false;
    } else if (status === "pending") {
      await this.cancelFollowRequest(followingId);
      return false;
    } else {
      return this.sendFollowRequest(followingId);
    }
  },

  async isFollowing(followerId: string, followingId: string): Promise<boolean> {
    if (followerId !== await getSignedInUserId()) return false;
    return (await this.getFollowStatus(followingId)) === "following";
  },

  async getFollowingList(userId: string): Promise<string[]> {
    return this.getConnectedUserIds(userId);
  },

  // =================== CHAT & MESSAGES ===================

  async getChats(): Promise<RealChat[]> {
    const user = await this.getActiveUser();
    if (!user) return [];

    const connectedIds = await this.getConnectedUserIds(user.id);
    if (connectedIds.length === 0) return [];

    let dbProfiles: any[] = [];
    try {
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .in("id", connectedIds);
      if (data) dbProfiles = data;
    } catch (e) {
      console.warn("Supabase fetch profiles for chats failed:", e);
    }

    const profiles = connectedIds.map(id => {
      const dbProf = dbProfiles.find(p => p.id === id);
      if (dbProf) return dbProf;
      const demo = DEMO_PROFILES.find(p => p.id === id);
      if (demo) {
        return {
          id: demo.id,
          full_name: demo.full_name,
          username: demo.username,
          avatar_url: demo.avatar_url
        };
      }
      return {
        id,
        full_name: "User " + id.substring(0, 4),
        username: "user_" + id.substring(0, 4),
        avatar_url: "/images/avatar_marcus_1779191788520.png"
      };
    });

    const chats: RealChat[] = await Promise.all(
      profiles.map(async (profile: any) => {
        const { data } = await supabase.from("messages")
          .select("id, senderId, content, createdAt, isRead, status")
          .or(`and(senderId.eq.${user.id},receiverId.eq.${profile.id}),and(senderId.eq.${profile.id},receiverId.eq.${user.id})`)
          .order("createdAt");

        const msgList: RealMessage[] = (data ?? []).map(message => ({
          id: message.id,
          senderId: message.senderId,
          senderName: message.senderId === user.id ? user.fullName : (profile.full_name || profile.username),
          senderAvatar: message.senderId === user.id ? user.avatar : (profile.avatar_url || "/images/avatar_marcus_1779191788520.png"),
          text: message.content,
          createdAt: message.createdAt,
          isRead: message.isRead ?? false,
          status: message.isRead ? "read" : (message.status || "sent"),
        }));

        const unread = msgList.filter(
          (m) => m.senderId !== user.id && !m.isRead
        ).length;

        const lastMsg = msgList[msgList.length - 1];

        return {
          id: profile.id,
          name: profile.full_name || profile.username || "User",
          username: profile.username || "",
          avatar: profile.avatar_url || "/images/avatar_marcus_1779191788520.png",
          messages: msgList,
          unreadCount: unread,
          lastMessageTime: lastMsg?.createdAt || "",
        };
      })
    );

    chats.sort(
      (a, b) =>
        new Date(b.lastMessageTime || 0).getTime() -
        new Date(a.lastMessageTime || 0).getTime()
    );

    return chats;
  },

  async getMessageRequests(): Promise<RealChat[]> {
    return (await this.getIncomingRequests()).map(request => ({
      id: request.senderId,
      name: request.senderName,
      username: request.senderUsername,
      avatar: request.senderAvatar,
      messages: [],
      unreadCount: 1,
      lastMessageTime: "",
    }));
  },

  async sendMessage(receiverId: string, text: string): Promise<RealMessage | null> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || !isValidUUID(receiverId)) return null;
    try {
      const response = await fetch(getApiUrl("/api/messages"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "send", receiverId, content: text }),
      });
      if (!response.ok) return null;
      const { data } = await response.json();
      const user = await this.getActiveUser();
      if (!user || user.id !== session.user.id || user.id !== await getSignedInUserId()) return null;
      return {
        id: data.id,
        senderId: user.id,
        senderName: user.fullName,
        senderAvatar: user.avatar,
        text: data.content,
        createdAt: data.createdAt,
        isRead: false,
        status: "sent",
      };
    } catch {
      return null;
    }
  },

  async markMessagesAsRead(chatUserId: string): Promise<void> {
    if (!isValidUUID(chatUserId)) return;
    await supabase.rpc("loop_message_receipt", {
      receipt_status: "read",
      chat_user_id: chatUserId,
    });
  },

  async markMessageDelivered(messageId: string): Promise<void> {
    if (!isValidUUID(messageId)) return;
    await supabase.rpc("loop_message_receipt", {
      receipt_status: "delivered",
      message_id: messageId,
    });
  },

  async getTotalUnreadCount(): Promise<number> {
    const userId = await getSignedInUserId();
    if (!userId) return 0;
    const { count } = await supabase.from("messages").select("id", { count: "exact", head: true })
      .eq("receiverId", userId).not("isRead", "is", true);
    return count ?? 0;
  },

  // =================== NOTIFICATIONS SYSTEM ===================

  async getNotifications(): Promise<RealNotification[]> {
    const user = await this.getActiveUser();
    if (!user) return [];

    // Get real incoming follow requests first!
    const incomingRequests = await this.getIncomingRequests();
    const requestNotifications: RealNotification[] = incomingRequests.map(r => ({
      id: r.id,
      receiverId: user.id,
      senderId: r.senderId,
      senderName: r.senderName,
      senderUsername: r.senderUsername,
      senderAvatar: r.senderAvatar,
      type: "follow_request",
      relatedId: r.id,
      isRead: false,
      createdAt: r.createdAt || new Date().toISOString()
    }));

    const getSimulated = (): RealNotification[] => [
      {
        id: "sim-1",
        receiverId: user.id,
        senderId: "sim-user-1",
        senderName: "Luna Dream",
        senderUsername: "luna_dream",
        senderAvatar: "/images/avatar_elena_1779191722727.png",
        type: "like_post",
        content: "your Cyberpunk visual art post",
        isRead: false,
        createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString()
      },
      {
        id: "sim-2",
        receiverId: user.id,
        senderId: "sim-user-2",
        senderName: "Elena Rostova",
        senderUsername: "elena_rostova",
        senderAvatar: "/images/avatar_elena_1779191722727.png",
        type: "comment_post",
        content: "Wow, this looks absolutely breathtaking! 😍",
        isRead: false,
        createdAt: new Date(Date.now() - 35 * 60 * 1000).toISOString()
      },
      {
        id: "sim-3",
        receiverId: user.id,
        senderId: "sim-user-3",
        senderName: "Marcus Vance",
        senderUsername: "marcus_v",
        senderAvatar: "/images/avatar_marcus_1779191788520.png",
        type: "like_reel",
        content: "your tech loop video reel",
        isRead: true,
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
      }
    ];

    // Check if the table was previously identified as missing to avoid console log spam
    if ((globalThis as any)._isNotificationsTableMissing) {
      return [...requestNotifications, ...getSimulated()];
    }

    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("receiver_id", user.id)
        .order("created_at", { ascending: false });

      if (error) throw error;
      if (!data) return requestNotifications;

      // Pre-batch missing profiles for notification senders in ONE database query
      const senderIds = Array.from(new Set(data.map((n: any) => n.sender_id)));
      const missingIds = senderIds.filter((id) => !profileCache.has(id));
      if (missingIds.length > 0) {
        try {
          const { data: dbProfiles } = await supabase
            .from("profiles")
            .select("*")
            .in("id", missingIds);
          if (dbProfiles) {
            dbProfiles.forEach((p: any) => {
              profileCache.set(p.id, {
                name: p.full_name || p.username || "Unknown User",
                username: p.username || "",
                avatar: p.avatar_url || "/images/avatar_marcus_1779191788520.png",
                bio: p.bio || "",
                gmail: p.gmail || "",
              });
            });
          }
        } catch (e) {
          console.warn("Batch profile prefetch error in getNotifications:", e);
        }
      }

      const dbNotifications = await Promise.all(
        data.map(async (n: any) => {
          const profile = await getProfile(n.sender_id);
          return {
            id: n.id,
            receiverId: n.receiver_id,
            senderId: n.sender_id,
            senderName: profile.name,
            senderUsername: profile.username,
            senderAvatar: profile.avatar,
            type: n.type as any,
            relatedId: n.related_id,
            content: n.content,
            isRead: n.is_read || false,
            createdAt: n.created_at || new Date().toISOString(),
          };
        })
      );

      const merged = [...requestNotifications, ...dbNotifications].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      return merged;
    } catch (err: any) {
      // Graceful fallback for when the notifications table hasn't been created yet
      if (err?.code === "PGRST205" || err?.message?.includes("public.notifications")) {
        (globalThis as any)._isNotificationsTableMissing = true;
        console.warn(
          "[Loop Info] The 'notifications' table does not exist in your Supabase database. " +
          "To enable database-backed notifications, copy the SQL script from " +
          "'loop/supabase_schema_update.md' (Part 2) and run it in your Supabase SQL Editor. " +
          "Falling back to live follow requests + simulated notifications (queries disabled to prevent console spam)."
        );
      } else {
        console.warn("Notifications table query failed, using live follow requests + simulated notifications:", err);
      }

      return [...requestNotifications, ...getSimulated()];
    }
  },

  async createNotification(
    receiverId: string,
    type: "like_post" | "like_reel" | "comment_post",
    relatedId?: string,
    content?: string
  ): Promise<boolean> {
    if ((globalThis as any)._isNotificationsTableMissing) return false;
    const user = await this.getActiveUser();
    if (!user || user.id === receiverId) return false;

    try {
      const { error } = await supabase.from("notifications").insert({
        receiver_id: receiverId,
        sender_id: user.id,
        type,
        related_id: relatedId,
        content,
        is_read: false
      });
      return !error;
    } catch (err) {
      console.warn("Could not save database notification (table may not exist yet):", err);
      return false;
    }
  },

  async markNotificationsAsRead(): Promise<void> {
    if ((globalThis as any)._isNotificationsTableMissing) return;
    const user = await this.getActiveUser();
    if (!user) return;

    try {
      await supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("receiver_id", user.id)
        .eq("is_read", false);
    } catch (err) {
      console.warn("Failed to mark notifications as read:", err);
    }
  },

  async deleteNotification(id: string): Promise<boolean> {
    if (id.startsWith("sim-")) return true;
    if ((globalThis as any)._isNotificationsTableMissing) return true;
    try {
      const { error } = await supabase
        .from("notifications")
        .delete()
        .eq("id", id);
      return !error;
    } catch (err) {
      console.warn("Failed to delete notification:", err);
      return false;
    }
  }
};
