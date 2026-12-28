"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { dbService, RealChat, RealUser, FollowRequest, MessageStatus } from "@/app/utils/dbService";
import { supabase } from "@/app/utils/supabase";
import Link from "next/link";
import { isPushSupported, getNotificationPermission, requestPushPermission } from "@/app/utils/pushService";

// ── Message status icon ────────────────────────────────────────────────────────
function MessageStatusIcon({ status }: { status?: MessageStatus }) {
  if (!status || status === "sending") {
    return (
      <span title="Sending..." style={{ color: "rgba(255,255,255,0.35)", display: "inline-flex", alignItems: "center" }}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
        </svg>
      </span>
    );
  }
  if (status === "sent") {
    return <span title="Sent" style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, fontWeight: 700, letterSpacing: -1 }}>✓</span>;
  }
  if (status === "delivered") {
    return <span title="Delivered" style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, fontWeight: 700, letterSpacing: -2 }}>✓✓</span>;
  }
  if (status === "read") {
    return <span title="Read" style={{ color: "#34B7F1", fontSize: 11, fontWeight: 700, letterSpacing: -2, textShadow: "0 0 6px rgba(52,183,241,0.5)" }}>✓✓</span>;
  }
  return null;
}

// ── Main component ─────────────────────────────────────────────────────────────
export default function Messages() {
  const [currentUser, setCurrentUser] = useState<RealUser | null>(null);
  const [activeTab, setActiveTab] = useState<"chats" | "requests">("chats");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [chats, setChats] = useState<RealChat[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FollowRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [newChatFlash, setNewChatFlash] = useState<string | null>(null);
  const [pushPermission, setPushPermission] = useState<"default" | "granted" | "denied" | "unsupported">("unsupported");
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<"connecting" | "connected" | "polling" | "error">("connecting");

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const selectedChatIdRef = useRef<string | null>(null);
  const currentUserRef = useRef<RealUser | null>(null);
  const hasInitiallySelectedRef = useRef(false);
  const loadingChats = useRef(false);
  const [chatError, setChatError] = useState("");
  const [older, setOlder] = useState<Record<string, RealChat["messages"]>>({});
  const [historyComplete, setHistoryComplete] = useState<Record<string, boolean>>({});
  const [loadingHistory, setLoadingHistory] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keep refs in sync
  useEffect(() => { selectedChatIdRef.current = selectedChatId; }, [selectedChatId]);
  useEffect(() => { currentUserRef.current = currentUser; }, [currentUser]);

  // ── Load all chats from DB ──────────────────────────────────────────────────
  const loadChats = useCallback(async () => {
    if (loadingChats.current || document.hidden) return;
    loadingChats.current = true;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session ? await dbService.getActiveUser() : null;
      if (!session || user?.id !== session.user.id) {
        setCurrentUser(null);
        setOlder({});
        setHistoryComplete({});
        setChats([]);
        setIncomingRequests([]);
        setSelectedChatId(null);
        return;
      }
      setCurrentUser(user);
      const [activeChats, requests] = await Promise.all([
        dbService.getChats(selectedChatIdRef.current ?? undefined),
        dbService.getIncomingRequests(),
      ]);
      const { data: auth } = await supabase.auth.getSession();
      if (auth.session?.user.id !== user.id) return;
      setChatError("");
      setChats(activeChats);
      setIncomingRequests(requests);

      if (
        activeChats.length > 0 &&
        !selectedChatIdRef.current &&
        !hasInitiallySelectedRef.current &&
        typeof window !== "undefined" &&
        window.innerWidth >= 1024
      ) {
        hasInitiallySelectedRef.current = true;
        setSelectedChatId(activeChats[0].id);
      }
    } catch (err) {
      setChatError("Messages are temporarily unavailable. Try again.");
    } finally {
      loadingChats.current = false;
      setLoading(false);
    }
  }, []);

  // ── Supabase Realtime subscription ─────────────────────────────────────────
  useEffect(() => {
    loadChats();
    setPushPermission(getNotificationPermission() as any);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let isMounted = true;

    const setupRealtime = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!isMounted) return;
      if (channel) await supabase.removeChannel(channel);
      const user = session?.user;
      if (!user || !isMounted) return;
      const { data: realtimeEnabled } = await supabase.rpc("loop_private_events_enabled");
      if (!isMounted) return;
      if (!realtimeEnabled) {
        setRealtimeStatus("polling");
        return;
      }
      channel = supabase.channel(`loop-private:messages:${user.id}`, { config: { private: true } });
      channel
        .on("broadcast", { event: "changed" }, () => {
          if (isMounted) void loadChats();
        })
        .subscribe((status) => {
          if (!isMounted) return;
          console.log("[Realtime] Channel status:", status);
          if (status === "SUBSCRIBED") {
            setRealtimeStatus("connected");
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            setRealtimeStatus("error");
            // Retry after 5 seconds
            if (retryTimeout) clearTimeout(retryTimeout);
            retryTimeout = setTimeout(() => {
              if (isMounted) setupRealtime();
            }, 5000);
          }
        });
    };

    setupRealtime();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_OUT" && event !== "SIGNED_IN") return;
      if (!session || (currentUserRef.current && currentUserRef.current.id !== session.user.id)) {
        setChats([]);
        setIncomingRequests([]);
        setSelectedChatId(null);
        setReplyText("");
        setCurrentUser(null);
      }
      // Supabase auth callbacks must finish before calling Auth methods again.
      setTimeout(() => {
        if (isMounted) {
          void setupRealtime();
          void loadChats();
        }
      }, 0);
    });

    // Fallback polling every 8 seconds (catches cases where realtime misses events)
    const pollInterval = setInterval(() => { if (isMounted) loadChats(); }, 8000);

    // Custom event listeners for same-tab notifications
    window.addEventListener("loop_follow_sync", loadChats);
    document.addEventListener("visibilitychange", loadChats);

    return () => {
      isMounted = false;
      subscription.unsubscribe();
      if (channel) supabase.removeChannel(channel).catch(() => {});
      if (retryTimeout) clearTimeout(retryTimeout);
      clearInterval(pollInterval);
      window.removeEventListener("loop_follow_sync", loadChats);
      document.removeEventListener("visibilitychange", loadChats);
    };
  }, [loadChats]);

  // ── Auto-scroll ─────────────────────────────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chats, selectedChatId]);

  const activeChat = chats.find(chat => chat.id === selectedChatId) ?? null;
  const prior = activeChat ? older[activeChat.id] ?? [] : [];
  const activeMessages = [...new Map([...prior, ...(activeChat?.messages ?? [])].map(message => [message.id, message])).values()];
  const unreadIds = activeMessages.filter(message => !message.isRead && message.senderId !== currentUser?.id)
    .map(message => message.id).join(",");

  useEffect(() => {
    void loadChats();
  }, [selectedChatId, loadChats]);

  useEffect(() => {
    if (!unreadIds || !currentUser || document.hidden) return;
    let active = true;
    const ids = new Set(unreadIds.split(","));
    const visible = activeMessages.filter(message => ids.has(message.id));
    dbService.markVisibleMessages(visible).then(() => {
      if (!active) return;
      setChats(previous => previous.map(chat => ({
        ...chat,
        messages: chat.messages.map(message => ids.has(message.id) ? { ...message, isRead: true, status: "read" } : message),
      })));
      setOlder(previous => Object.fromEntries(Object.entries(previous).map(([key, messages]) =>
        [key, messages.map(message => ids.has(message.id) ? { ...message, isRead: true, status: "read" } : message)]
      )));
    }).catch(() => { if (active) setChatError("Read receipts could not sync."); });
    return () => { active = false; };
  // The receipt depends on the visible IDs. Polling rebuilds message objects.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadIds, currentUser?.id]);

  const loadOlder = async () => {
    const first = activeMessages[0];
    if (!first || !activeChat || loadingHistory) return;
    setLoadingHistory(true);
    const account = currentUser?.id;
    try {
      const page = await dbService.getOlderMessages(activeChat, first);
      if (currentUserRef.current?.id !== account) return;
      setOlder(previous => ({ ...previous, [activeChat.id]: [...page, ...(previous[activeChat.id] ?? [])] }));
      if (page.length < 50) setHistoryComplete(previous => ({ ...previous, [activeChat.id]: true }));
    } catch {
      setChatError("Earlier messages could not load.");
    } finally {
      setLoadingHistory(false);
    }
  };

  // ── Send message ────────────────────────────────────────────────────────────
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = replyText.trim();
    if (!text || !activeChat?.connected || !currentUser || sending) return;

    setReplyText("");
    setSending(true);

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const optimisticMsg = {
      id: tempId,
      senderId: currentUser.id,
      senderName: currentUser.fullName,
      senderAvatar: currentUser.avatar,
      text,
      createdAt: new Date().toISOString(),
      isRead: false,
      status: "sending" as MessageStatus,
    };

    // Show optimistic message immediately
    setChats(prev => prev.map(c =>
      c.id === activeChat.id
        ? { ...c, messages: [...c.messages, optimisticMsg], lastMessageTime: optimisticMsg.createdAt }
        : c
    ));

    try {
      const result = await dbService.sendMessage(activeChat.id, text);

      if (!result) throw new Error("Message could not be sent");
      setChats(prev => prev.map(chat => chat.id === activeChat.id
        ? { ...chat, messages: chat.messages.map(message => message.id === tempId ? result : message) }
        : chat));
    } catch {
      setChats(prev => prev.map(chat => chat.id === activeChat.id
        ? { ...chat, messages: chat.messages.filter(message => message.id !== tempId) }
        : chat));
      if (currentUserRef.current?.id === currentUser.id) {
        setReplyText(value => value || text);
        setChatError("Message could not be sent. Try again.");
      }
    } finally {
      setSending(false);
      // Reload from DB to get fresh state (also confirms the message is saved)
      setTimeout(() => loadChats(), 1000);
    }
  };

  // ── Handle Enter key ────────────────────────────────────────────────────────
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // ── Accept follow request ───────────────────────────────────────────────────
  const handleAcceptRequest = async (req: FollowRequest) => {
    setAcceptingId(req.id);
    try {
      if (!await dbService.acceptFollowRequest(req.id)) {
        await loadChats();
        return;
      }
      setIncomingRequests(prev => prev.filter(r => r.id !== req.id));
      const newChatObj: RealChat = {
        connected: true,
        id: req.senderId, name: req.senderName, username: req.senderUsername,
        avatar: req.senderAvatar, messages: [], unreadCount: 0, lastMessageTime: new Date().toISOString()
      };
      setChats(prev => prev.some(c => c.id === req.senderId) ? prev : [newChatObj, ...prev]);
      setSelectedChatId(req.senderId);
      setActiveTab("chats");
      setNewChatFlash(req.senderId);
      setTimeout(() => setNewChatFlash(null), 3000);
      const updatedChats = await dbService.getChats(req.senderId);
      setChats(updatedChats);
      setSelectedChatId(updatedChats.find(c => c.id === req.senderId)?.id || req.senderId);
    } catch (err) {
      console.error("[acceptRequest] Error:", err);
    } finally {
      setAcceptingId(null);
    }
  };

  const handleRejectRequest = async (requestId: string) => {
    if (!await dbService.rejectFollowRequest(requestId)) {
      setChatError("Could not decline the request.");
      return;
    }
    await loadChats();
  };

  const handleEnablePush = async () => {
    if (!currentUser) return;
    const result = await requestPushPermission(currentUser.id);
    setPushPermission(result as any);
    if (result === "granted") setPushBannerDismissed(true);
  };

  const handleDraftReply = () => {
    const drafts = [
      "That sounds absolutely phenomenal! Let's collaborate on this.",
      "Totally agree — the aesthetics on your latest post are incredible.",
      "Awesome! I'll check out your latest story right now.",
    ];
    setReplyText(drafts[Math.floor(Math.random() * drafts.length)]);
    inputRef.current?.focus();
  };


  const filteredChats = chats.filter(c =>
    c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const formatTime = (dateStr: string) => {
    if (!dateStr) return "";
    const date = new Date(dateStr);
    const diffMs = Date.now() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    if (diffMins < 1) return "now";
    if (diffMins < 60) return `${diffMins}m`;
    if (diffHours < 24) return `${diffHours}h`;
    if (diffDays < 7) return `${diffDays}d`;
    return date.toLocaleDateString();
  };

  const totalUnread = chats.reduce((sum, c) => sum + c.unreadCount, 0);

  // ── Loading state ───────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="pt-32 flex flex-col items-center justify-center space-y-4 min-h-[50vh]">
        <span className="material-symbols-outlined animate-spin text-[36px] text-primary">progress_activity</span>
        <p className="text-xs font-semibold text-primary/60 font-sans tracking-widest">DECRYPTING SECURE FEED...</p>
      </div>
    );
  }

  // ── Not logged in ───────────────────────────────────────────────────────────
  if (!currentUser) {
    return (
      <div className="pt-20 pb-32 md:py-0 max-w-md mx-auto h-[70vh] flex flex-col items-center justify-center">
        <div className="glass-panel p-8 rounded-2xl border border-primary/20 shadow-[0_0_30px_rgba(255,255,255,0.08)] text-center space-y-6">
          <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary animate-pulse">
            <span className="material-symbols-outlined text-[32px]">chat</span>
          </div>
          <h2 className="text-xl font-bold tracking-widest uppercase text-white font-sans">Secure Messages</h2>
          <p className="text-xs text-white/50 leading-relaxed font-sans">Connect to the cyber-feed to start chatting.</p>
          <Link href="/login" className="block w-full py-3 rounded-xl bg-primary text-black font-bold text-xs tracking-widest shadow-lg hover:bg-primary/95 transition-all text-center font-sans uppercase">
            ESTABLISH CONNECTION
          </Link>
        </div>
      </div>
    );
  }

  const showPushBanner = isPushSupported() && pushPermission === "default" && !pushBannerDismissed && !!currentUser;

  return (
    <div className="pt-20 pb-32 md:py-0 flex flex-col gap-0 max-w-5xl mx-auto">

      {/* Push Permission Banner */}
      {showPushBanner && (
        <div className="mx-0 mb-3 px-4 py-3 rounded-xl flex items-center gap-3 border"
          style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.12)", backdropFilter: "blur(12px)" }}>
          <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <span className="material-symbols-outlined text-primary text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>notifications</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-white">Get notified of new messages</p>
            <p className="text-[10px] text-white/50 mt-0.5">Enable push notifications to never miss a reply.</p>
          </div>
          <button id="enable-push-notifications-btn" onClick={handleEnablePush}
            className="px-3 py-1.5 rounded-lg bg-primary text-black text-[10px] font-bold uppercase tracking-wider active:scale-95 transition-all flex-shrink-0">
            Enable
          </button>
          <button onClick={() => setPushBannerDismissed(true)}
            className="w-7 h-7 flex items-center justify-center rounded-full text-white/30 hover:text-white hover:bg-white/10 transition-all flex-shrink-0">
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {/* Main Layout */}
      <div className="flex flex-col lg:flex-row gap-6 h-[calc(100vh-130px)] md:h-[calc(100vh-64px)] animate-in fade-in duration-300">

        {/* ── Sidebar ─────────────────────────────────────────────────────── */}
        <div className={`w-full lg:w-96 flex flex-col h-full bg-transparent overflow-y-auto no-scrollbar pr-2 lg:border-r border-primary/10 ${selectedChatId ? "hidden lg:flex" : "flex"}`}>
          <div className="flex items-center justify-between mb-4 hidden lg:flex">
            <h2 className="text-xl font-bold tracking-widest uppercase text-primary font-sans">Cyber Messages</h2>
            {/* Realtime indicator */}
            <div className="flex items-center gap-1.5">
              <div className={`w-2 h-2 rounded-full ${realtimeStatus === "connected" ? "bg-green-400" : realtimeStatus === "error" ? "bg-red-400" : "bg-yellow-400 animate-pulse"}`} />
              <span className="text-[9px] text-white/30 uppercase tracking-widest">
                {realtimeStatus === "connected" ? "Live" : realtimeStatus === "error" ? "Offline" : realtimeStatus === "polling" ? "Auto-refresh" : "Connecting"}
              </span>
            </div>
          </div>

          {/* Tabs */}
          <nav className="flex gap-2 mb-4 overflow-x-auto no-scrollbar py-1">
            <button onClick={() => setActiveTab("chats")}
              className={`px-4 py-2 rounded-full active:scale-95 transition-all text-[10px] uppercase font-bold tracking-wider relative font-sans ${activeTab === "chats" ? "bg-primary text-black shadow-[0_0_12px_rgba(255,255,255,0.2)]" : "bg-black/60 border border-primary/20 text-white/60 hover:text-white"}`}>
              CHATS
              {totalUnread > 0 && (
                <span className="absolute -top-1 -right-1 w-5 h-5 bg-primary text-black text-[10px] font-bold rounded-full flex items-center justify-center shadow-[0_0_10px_rgba(255,255,255,0.3)]">{totalUnread}</span>
              )}
            </button>
            <button onClick={() => setActiveTab("requests")}
              className={`px-4 py-2 rounded-full active:scale-95 transition-all text-[10px] uppercase font-bold tracking-wider relative font-sans ${activeTab === "requests" ? "bg-primary text-black shadow-[0_0_12px_rgba(255,255,255,0.2)]" : "bg-black/60 border border-primary/20 text-white/60 hover:text-white"}`}>
              REQUESTS
              {incomingRequests.length > 0 && (
                <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">{incomingRequests.length}</span>
              )}
            </button>
          </nav>

          {/* Search */}
          <div className="relative mb-4">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 material-symbols-outlined text-primary/40 text-[20px]">search</span>
            <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
              className="w-full h-11 pl-12 pr-4 rounded-xl bg-black/60 border border-primary/20 focus:border-primary placeholder:text-white/30 font-sans text-sm transition-all text-white"
              placeholder="Search conversations…" />
          </div>

          {/* Chat List */}
          {activeTab === "chats" ? (
            <div className="space-y-2 flex-1 overflow-y-auto no-scrollbar">
              {filteredChats.length === 0 ? (
                <div className="text-center py-12 space-y-3">
                  <span className="material-symbols-outlined text-white/20 text-[40px]">forum</span>
                  <p className="text-sm text-white/50 font-bold">No active feeds</p>
                  <p className="text-xs text-white/30">Connect with creators to exchange secure data packs</p>
                  <button onClick={() => setActiveTab("requests")}
                    className="px-4 py-2 bg-primary/10 text-primary border border-primary/20 rounded-full text-xs font-bold hover:bg-primary/20">
                    {incomingRequests.length > 0 ? `View ${incomingRequests.length} Connection Request${incomingRequests.length > 1 ? "s" : ""}` : "View requests"}
                  </button>
                </div>
              ) : (
                filteredChats.map(c => {
                  const isSelected = c.id === selectedChatId;
                  const isNew = newChatFlash === c.id;
                  const lastMsg = c.messages[c.messages.length - 1];
                  return (
                    <div role="button" tabIndex={0} aria-pressed={isSelected} key={c.id} onKeyDown={event => {
                      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedChatId(c.id); }
                    }} onClick={() => setSelectedChatId(c.id)}
                      className={`p-3.5 rounded-xl flex items-center gap-3 cursor-pointer border transition-all ${isNew ? "bg-primary/10 border-primary animate-pulse" : isSelected ? "bg-primary/5 border-primary/30 shadow-[0_0_15px_rgba(255,255,255,0.04)]" : "border-primary/5 hover:bg-primary/[0.03] hover:border-primary/10"}`}>
                      <div className="relative flex-shrink-0">
                        <img className="w-11 h-11 rounded-full object-cover border border-primary/10" src={c.avatar} alt={c.name} />
                        {c.unreadCount > 0 && (
                          <div className="absolute -top-1 -right-1 w-5 h-5 bg-primary text-black text-[9px] font-bold rounded-full flex items-center justify-center shadow-[0_0_8px_rgba(255,255,255,0.3)]">{c.unreadCount}</div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-baseline">
                          <h3 className="font-bold text-sm text-white truncate">{c.name}</h3>
                          {lastMsg && <span className="text-[10px] text-white/30 flex-shrink-0 ml-2">{formatTime(lastMsg.createdAt)}</span>}
                        </div>
                        <p className="text-xs text-primary/80 font-semibold">@{c.username}</p>
                        <p className={`text-xs truncate mt-0.5 ${c.unreadCount > 0 ? "text-white font-semibold" : "text-white/40"}`}>
                          {lastMsg ? (lastMsg.senderId === currentUser.id ? "You: " : "") + lastMsg.text : "Say hello!"}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* Requests Tab */
            <div className="space-y-3 flex-1 overflow-y-auto no-scrollbar">
              {incomingRequests.length === 0 ? (
                <div className="text-center py-12 space-y-3">
                  <span className="material-symbols-outlined text-white/20 text-[40px]">person_add</span>
                  <p className="text-sm text-white/50 font-bold">You’re all caught up</p>
                  <p className="text-xs text-white/30">When someone connects, it appears here</p>
                </div>
              ) : (
                incomingRequests.map(req => (
                  <div key={req.id} className="p-4 rounded-xl glass-panel border border-primary/20 space-y-3 bg-[#050505]/45">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary border border-primary/20 rounded-full text-[9px] font-bold uppercase tracking-wider">
                        <span className="material-symbols-outlined text-[11px]">person_add</span>
                        Connection request
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Link href={`/user?username=${req.senderUsername || req.senderId}`}>
                        <img src={req.senderAvatar} alt={req.senderName} className="w-12 h-12 rounded-full object-cover border border-primary/10" />
                      </Link>
                      <div className="flex-1 min-w-0">
                        <Link href={`/user?username=${req.senderUsername || req.senderId}`} className="font-bold text-sm text-white block hover:text-primary transition-colors truncate">{req.senderName}</Link>
                        <p className="text-xs text-primary font-semibold">@{req.senderUsername}</p>
                        <p className="text-[10px] text-white/30">{formatTime(req.createdAt)}</p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => handleAcceptRequest(req)} disabled={acceptingId === req.id}
                        className="flex-1 py-2.5 bg-primary text-black rounded-xl text-xs font-bold active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-60">
                        {acceptingId === req.id
                          ? <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>
                          : <><span className="material-symbols-outlined text-[16px]">check_circle</span>Approve Link</>}
                      </button>
                      <button onClick={() => handleRejectRequest(req.id)} disabled={acceptingId === req.id}
                        className="px-4 py-2.5 bg-black/60 border border-primary/15 text-white/70 hover:text-white rounded-xl text-xs font-bold active:scale-95 transition-all">
                        Decline
                      </button>
                    </div>
                    <p className="text-[10px] text-white/30 text-center">Accepting configures a persistent secure chat between your accounts.</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* ── Chat Window ─────────────────────────────────────────────────── */}
        {activeChat ? (
          <div className={`flex-1 flex flex-col glass-panel rounded-2xl border border-primary/25 shadow-[0_0_30px_rgba(255,255,255,0.04)] overflow-hidden h-full ${selectedChatId ? "flex" : "hidden lg:flex"}`}>

            {/* Header */}
            <div className="p-4 border-b border-primary/10 flex justify-between items-center bg-black/40 backdrop-blur-md">
              <div className="flex items-center gap-3">
                <button onClick={() => setSelectedChatId(null)}
                  className="lg:hidden w-8 h-8 flex items-center justify-center rounded-full hover:bg-primary/10 active:scale-95 transition-all text-primary mr-1">
                  <span className="material-symbols-outlined text-[24px]">arrow_back</span>
                </button>
                <Link href={`/user?username=${activeChat.username || activeChat.id}`} className="flex items-center gap-3 hover:opacity-85 transition-opacity">
                  <img className="w-10 h-10 rounded-full object-cover border border-primary/10" src={activeChat.avatar} alt={activeChat.name} />
                  <div className="text-left">
                    <h3 className="font-bold text-[14px] leading-tight text-white">{activeChat.name}</h3>
                    <div className="flex items-center gap-2">
                      <p className="text-xs text-primary font-semibold">@{activeChat.username}</p>
                      {/* Live dot */}
                      <div className={`w-1.5 h-1.5 rounded-full ${realtimeStatus === "connected" ? "bg-green-400" : "bg-white/20"}`} />
                    </div>
                  </div>
                </Link>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={handleDraftReply}
                  className="flex items-center gap-1 px-3 py-1.5 bg-primary/10 text-primary border border-primary/20 rounded-full text-xs font-bold whitespace-nowrap active:scale-95 transition-all">
                  <span className="material-symbols-outlined text-[15px]">auto_awesome</span>Draft
                </button>
              </div>
            </div>

            {/* Messages area */}
            <div className="flex-1 p-4 overflow-y-auto no-scrollbar space-y-3 bg-gradient-to-b from-[#050505]/40 to-transparent">
              {activeChat.messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-3">
                  <span className="material-symbols-outlined text-primary/30 text-[48px] animate-pulse">waving_hand</span>
                  <p className="text-sm text-white/50 font-bold">The conversation starts here.</p>
                  <p className="text-xs text-white/30 max-w-xs">Say hello to @{activeChat.username} — start transmitting.</p>
                </div>
              ) : (
                activeMessages.map((msg, i) => {
                  const isMe = msg.senderId === currentUser.id;

                  const prevMsg = activeChat.messages[i - 1];
                  const showAvatar = !isMe && (!prevMsg || prevMsg.senderId !== msg.senderId);

                  return (
                    <div key={msg.id} className={`flex ${isMe ? "flex-col items-end" : "flex-col items-start"}`}>
                      {/* Sender avatar for received messages */}
                      {!isMe && showAvatar && (
                        <div className="flex items-center gap-1.5 mb-1 ml-1">
                          <img src={activeChat.avatar} className="w-5 h-5 rounded-full object-cover border border-primary/10" alt="" />
                          <span className="text-[9px] text-white/30 font-semibold">{activeChat.name}</span>
                        </div>
                      )}

                      <div className={`max-w-[72%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        isMe
                          ? "bg-primary/20 border border-primary/35 text-white rounded-tr-sm shadow-[0_0_20px_rgba(255,255,255,0.03)]"
                          : "bg-white/[0.06] border border-white/10 text-white/90 rounded-tl-sm"
                      }`}>
                        {msg.text}
                      </div>

                      {/* Timestamp + status */}
                      <div className={`flex items-center gap-1.5 mt-0.5 px-1 ${isMe ? "flex-row-reverse" : "flex-row"}`}>
                        <span className="text-[9px] text-white/25">{formatTime(msg.createdAt)}</span>
                        {isMe && <MessageStatusIcon status={msg.status} />}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {chatError && <p role="alert" className="px-4 text-sm text-error">{chatError} <button type="button" onClick={() => void loadChats()}>Retry</button></p>}
            {activeMessages.length > 0 && !historyComplete[activeChat.id] && (
              <button type="button" disabled={loadingHistory} onClick={loadOlder} className="text-sm text-primary p-2">
                {loadingHistory ? "Loading…" : "Load earlier messages"}
              </button>
            )}
            {!activeChat.connected && <p className="px-4 text-sm text-white/60">Reconnect to send new messages.</p>}
            {/* Input */}
            <form onSubmit={handleSendMessage}
              className="p-4 border-t border-primary/10 bg-black/40 backdrop-blur-md flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={replyText}
                onChange={e => setReplyText(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={sending || !activeChat.connected}
                className="flex-1 bg-black/60 border border-primary/20 rounded-2xl px-5 py-3 text-sm focus:outline-none focus:border-primary/60 text-white placeholder:text-white/25 font-sans transition-all disabled:opacity-50"
                placeholder={sending ? "Sending..." : `Message @${activeChat.username || "..."}...`}
              />
              <button type="submit" disabled={!replyText.trim() || sending || !activeChat.connected} aria-label="Send message"
                className="w-11 h-11 bg-primary hover:scale-105 hover:shadow-[0_0_15px_rgba(255,255,255,0.3)] text-black rounded-2xl flex items-center justify-center shadow-lg active:scale-95 transition-all flex-shrink-0 disabled:opacity-50 disabled:scale-100">
                {sending
                  ? <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                  : <span className="material-symbols-outlined text-[20px] font-bold">send</span>}
              </button>
            </form>
          </div>
        ) : (
          /* No chat selected */
          <div className={`flex-1 flex flex-col items-center justify-center glass-panel rounded-2xl border border-primary/20 shadow-xl bg-black/10 h-full text-center p-6 space-y-4 ${selectedChatId ? "flex" : "hidden lg:flex"}`}>
            <span className="material-symbols-outlined text-primary/20 text-[56px] filter drop-shadow-[0_0_20px_rgba(255,255,255,0.04)]">chat_bubble</span>
            <p className="text-base font-bold text-white uppercase tracking-wider">A space to connect</p>
            <p className="text-xs text-white/40 max-w-xs leading-relaxed">
              {chats.length === 0 ? "Connect with someone in the community to start a conversation." : "Choose a conversation to pick up where you left off."}
            </p>
            {chats.length === 0 && (
              <div className="flex gap-2">
                <button onClick={() => setActiveTab("requests")}
                  className="px-5 py-2.5 bg-primary text-black rounded-xl font-bold text-xs uppercase tracking-wider active:scale-95 transition-all shadow-[0_0_15px_rgba(255,255,255,0.18)] font-sans">
                  {incomingRequests.length > 0 ? `VIEW ${incomingRequests.length} HANDSHAKE${incomingRequests.length > 1 ? "S" : ""}` : "VIEW HANDSHAKES"}
                </button>
                <Link href="/explore" className="px-5 py-2.5 bg-black/60 border border-primary/20 text-primary rounded-xl font-bold text-xs uppercase tracking-wider active:scale-95 transition-all font-sans">
                  EXPLORE
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
