"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";

// ── Types ─────────────────────────────────────────────────────────────────────

interface ToastMessage {
  id: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  text: string;
  chatId: string;           // used to navigate to correct chat on click
  receivedAt: number;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const TOAST_DURATION_MS = 5000;
const MAX_TOASTS = 3;

// ── Component ─────────────────────────────────────────────────────────────────

export default function MessageToast() {
  const pathname = usePathname();
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Don't show any toasts while the user is on the /messages page
  const isOnMessages = pathname === "/messages";

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const addToast = useCallback(
    (toast: Omit<ToastMessage, "id" | "receivedAt">) => {
      if (isOnMessages) return;           // suppress — user is already in chat

      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const newToast: ToastMessage = { ...toast, id, receivedAt: Date.now() };

      setToasts((prev) => {
        const updated = [newToast, ...prev].slice(0, MAX_TOASTS);
        return updated;
      });

      // Auto-dismiss after TOAST_DURATION_MS
      const timer = setTimeout(() => dismissToast(id), TOAST_DURATION_MS);
      timersRef.current.set(id, timer);
    },
    [isOnMessages, dismissToast]
  );

  // Navbar dispatches this only after an authorized message read.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as {
        senderId: string;
        senderName: string;
        senderUsername: string;
        senderAvatar: string;
        text: string;
        chatId: string;
      };
      if (!detail) return;
      addToast({
        senderName: detail.senderName || "Someone",
        senderUsername: detail.senderUsername || "",
        senderAvatar: detail.senderAvatar || "/images/avatar_marcus_1779191788520.png",
        text: detail.text || "Sent you a message",
        chatId: detail.chatId || detail.senderId,
      });
    };

    window.addEventListener("loop_new_message", handler);
    return () => window.removeEventListener("loop_new_message", handler);
  }, [addToast]);

  // Clear timers on unmount
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-4 right-4 z-[9999] flex flex-col gap-3 pointer-events-none"
      style={{ maxWidth: "360px", width: "calc(100vw - 32px)" }}
      aria-live="polite"
      aria-label="Message notifications"
    >
      {toasts.map((toast) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          onDismiss={() => dismissToast(toast.id)}
        />
      ))}
    </div>
  );
}

// ── Individual Toast Card ─────────────────────────────────────────────────────

function ToastCard({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: () => void;
}) {
  const [visible, setVisible] = useState(false);

  // Trigger enter animation on mount
  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 10);
    return () => clearTimeout(t);
  }, []);

  const handleDismiss = () => {
    setVisible(false);
    setTimeout(onDismiss, 300); // wait for exit animation
  };

  return (
    <div
      className="pointer-events-auto"
      style={{
        transform: visible ? "translateY(0) scale(1)" : "translateY(-16px) scale(0.97)",
        opacity: visible ? 1 : 0,
        transition: "transform 0.3s cubic-bezier(0.34,1.56,0.64,1), opacity 0.25s ease",
      }}
    >
      <div
        className="relative rounded-2xl overflow-hidden"
        style={{
          background: "rgba(10,10,10,0.85)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          border: "1px solid rgba(255,255,255,0.12)",
          boxShadow:
            "0 8px 32px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04) inset, 0 0 20px rgba(255,255,255,0.03)",
        }}
      >
        {/* Glow accent line at top */}
        <div
          className="absolute top-0 left-0 right-0 h-[1px]"
          style={{
            background:
              "linear-gradient(90deg, transparent, rgba(255,255,255,0.3) 40%, rgba(255,255,255,0.3) 60%, transparent)",
          }}
        />

        {/* Progress bar — auto-dismiss indicator */}
        <div className="absolute top-0 left-0 h-[2px] bg-primary/70 rounded-full"
          style={{
            width: "100%",
            animation: `loop-toast-shrink ${TOAST_DURATION_MS}ms linear forwards`,
          }}
        />

        <div className="p-4 flex items-start gap-3">
          {/* Avatar */}
          <div className="relative flex-shrink-0">
            <img
              src={toast.senderAvatar}
              alt={toast.senderName}
              className="w-11 h-11 rounded-full object-cover border border-white/10"
              onError={(e) => {
                (e.target as HTMLImageElement).src = "/images/avatar_marcus_1779191788520.png";
              }}
            />
            {/* Online indicator dot */}
            <div className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-green-400 rounded-full border-2 border-black shadow-[0_0_6px_rgba(74,222,128,0.8)]" />
          </div>

          {/* Text content */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 mb-0.5">
              <span className="material-symbols-outlined text-primary text-[14px]">chat_bubble</span>
              <span className="text-[10px] font-bold tracking-widest uppercase text-primary/80 font-sans">
                New Message
              </span>
            </div>
            <p className="text-sm font-bold text-white truncate leading-tight">
              {toast.senderName}
              {toast.senderUsername && (
                <span className="text-primary/70 font-medium ml-1 text-xs">@{toast.senderUsername}</span>
              )}
            </p>
            <p className="text-xs text-white/60 mt-0.5 line-clamp-2 leading-relaxed">{toast.text}</p>
          </div>

          {/* Dismiss button */}
          <button
            onClick={handleDismiss}
            className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-white/30 hover:text-white hover:bg-white/10 transition-all active:scale-90 mt-0.5"
            aria-label="Dismiss notification"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>

        {/* Reply button */}
        <div className="px-4 pb-3 flex gap-2">
          <Link
            href="/messages"
            onClick={handleDismiss}
            className="flex-1 py-2 rounded-xl text-center text-xs font-bold tracking-wider uppercase text-black bg-primary hover:bg-primary/90 active:scale-95 transition-all shadow-[0_0_12px_rgba(255,255,255,0.15)] font-sans"
          >
            Reply
          </Link>
          <button
            onClick={handleDismiss}
            className="px-4 py-2 rounded-xl text-xs font-bold tracking-wider uppercase text-white/50 hover:text-white border border-white/10 hover:border-white/20 active:scale-95 transition-all font-sans"
          >
            Later
          </button>
        </div>
      </div>
    </div>
  );
}
