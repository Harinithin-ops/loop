"use client";

import React, { useState, useEffect, useRef } from "react";
import { dbService, RealReel, RealUser } from "@/app/utils/dbService";
import Link from "next/link";

export default function ReelsPage() {
  const [reels, setReels] = useState<RealReel[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [reactions, setReactions] = useState<Record<string, { liked: boolean; count: number }>>({});
  const [more, setMore] = useState(true);
  const [paging, setPaging] = useState(false);
  const [error, setError] = useState("");
  const [currentUser, setCurrentUser] = useState<RealUser | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const reelRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const load = async () => {
      try {
        const [data, userObj] = await Promise.all([
          dbService.getReels(),
          dbService.getActiveUser()
        ]);
        setReels(data);
        setMore(data.length === 12);
        setReactions(await dbService.getReactions("reel", data.map(reel => reel.id)));
        setCurrentUser(userObj);
      } catch (err) {
        setError("Could not load reels.");
      } finally {
        setLoading(false);
      }
    };
    load();
    window.addEventListener("loop_feed_refresh", load);
    return () => window.removeEventListener("loop_feed_refresh", load);
  }, []);

  // Intersection Observer for auto-play active reel
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const idx = Number(entry.target.getAttribute("data-index"));
          if (entry.isIntersecting) {
            setActiveIndex(idx);
            const video = entry.target.querySelector("video");
            if (video) video.play().catch(() => {});
          } else {
            const video = entry.target.querySelector("video");
            if (video) video.pause();
          }
        });
      },
      { threshold: 0.7 }
    );

    reelRefs.current.forEach((ref) => {
      if (ref) observer.observe(ref);
    });

    return () => observer.disconnect();
  }, [reels]);

  const handleLike = async (id: string) => {
    try {
      await dbService.setReaction("reel", id, !reactions[id]?.liked);
      const data = await dbService.getReactions("reel", [id]);
      setReactions(previous => ({ ...previous, [id]: data[id] ?? { liked: false, count: 0 } }));
    } catch {
      setError(currentUser ? "Could not save your reaction." : "Sign in to react.");
    }
  };

  const loadMore = async () => {
    if (paging || !more) return;
    setPaging(true);
    try {
      const data = await dbService.getReels(reels.length);
      setMore(data.length === 12);
      setReels(previous => [...new Map([...previous, ...data].map(reel => [reel.id, reel])).values()]);
      const next = await dbService.getReactions("reel", data.map(reel => reel.id));
      setReactions(previous => ({ ...previous, ...next }));
    } catch {
      setError("Could not load more reels.");
    } finally {
      setPaging(false);
    }
  };

  const scrollToReel = (direction: "up" | "down") => {
    const nextIdx = direction === "down" ? Math.min(activeIndex + 1, reels.length - 1) : Math.max(activeIndex - 1, 0);
    reelRefs.current[nextIdx]?.scrollIntoView({ behavior: "smooth" });
  };

  const handleDeleteReel = async (reelId: string) => {
    if (!confirm("Are you sure you want to delete this reel?")) return;

    try {
      const success = await dbService.deleteReel(reelId);
      if (success) {
        setReels((prev) => prev.filter((r) => r.id !== reelId));
        alert("Reel deleted successfully!");
      } else {
        alert("Failed to delete reel.");
      }
    } catch (err) {
      console.error("Error deleting reel:", err);
      alert("An error occurred while deleting the reel.");
    }
  };

  if (loading) {
    return (
      <div className="pt-32 flex flex-col items-center justify-center space-y-4">
        <span className="material-symbols-outlined animate-spin text-[36px] text-primary">progress_activity</span>
        <p className="text-sm font-semibold text-outline-variant font-label-caps tracking-wider">LOADING REELS...</p>
      </div>
    );
  }

  if (reels.length === 0) {
    return (
      <div className="pt-20 pb-32 md:py-0 max-w-md mx-auto h-[70vh] flex flex-col items-center justify-center">
        <div className="glass-panel p-8 rounded-2xl border border-white/50 shadow-xl text-center space-y-6 w-full">
          <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary">
            <span className="material-symbols-outlined text-[32px]">movie</span>
          </div>
          <h2 className="text-2xl font-bold font-headline-md text-on-surface">{error || "No reels yet"}</h2>
          <p className="text-sm text-on-surface-variant leading-relaxed">
            Be the first to post a reel! Click <strong>Create</strong> in the sidebar and select <strong>Reel</strong>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-16 pb-24 md:pt-0 md:pb-0 max-w-[480px] mx-auto">
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      {/* Reels vertical scroll container */}
      <div ref={containerRef} className="snap-y snap-mandatory overflow-y-auto h-[calc(100vh-64px)] no-scrollbar py-2">
        {reels.map((reel, index) => (
          <div
            key={reel.id}
            ref={(el) => { reelRefs.current[index] = el; }}
            data-index={index}
            className="snap-start h-[calc(100vh-76px)] w-full relative bg-black rounded-2xl border border-primary/20 overflow-hidden mb-4 shadow-[0_10px_35px_rgba(0,0,0,0.9),_0_0_20px_rgba(255,255,255,0.04)]"
          >
            {/* Video */}
            <video
              src={Math.abs(index - activeIndex) <= 1 ? reel.videoUrl : undefined}
              preload={index === activeIndex ? "auto" : "none"}
              className="w-full h-full object-contain bg-black"
              loop
              autoPlay={index === activeIndex}
              muted={index !== activeIndex}
              playsInline
              onClick={(e) => {
                const v = e.currentTarget;
                void (v.paused ? v.play() : v.pause());
              }}
            />

            {/* Gradient overlay at bottom */}
            <div className="absolute bottom-0 left-0 right-0 h-48 bg-gradient-to-t from-black/90 via-black/40 to-transparent pointer-events-none" />

            {/* Bottom info: user + caption */}
            <div className="absolute bottom-6 left-4 right-16 space-y-2.5 z-10 text-left">
              <Link href={`/user?username=${reel.userUsername || reel.userId}`} className="flex items-center gap-3 group w-fit">
                <div className="w-10 h-10 rounded-full p-[1.5px] bg-primary/20 group-hover:bg-primary shadow-[0_0_10px_rgba(255,255,255,0.15)] transition-all duration-300">
                  <img src={reel.userAvatar} alt="" className="w-full h-full rounded-full border border-background object-cover" />
                </div>
                <span className="text-white font-bold text-[14px] group-hover:text-primary transition-colors tracking-wide drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">
                  @{reel.userUsername || reel.userName}
                </span>
              </Link>
              {reel.caption && (
                <p className="text-white/90 text-[13.5px] leading-relaxed drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] pr-2 font-sans font-medium">{reel.caption}</p>
              )}

              {/* Audio Waveform Indicator */}
              <div className="flex items-center gap-2 text-primary bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-full border border-primary/20 w-fit mt-1 shadow-md">
                <span className="material-symbols-outlined text-[13px] animate-pulse">music_note</span>
                <span className="text-[9.5px] uppercase font-bold tracking-widest font-sans">System Audio Feed</span>
                <div className="flex items-end h-3 gap-[1.5px] ml-1">
                  <span className="wave-bar"></span>
                  <span className="wave-bar"></span>
                  <span className="wave-bar"></span>
                  <span className="wave-bar"></span>
                  <span className="wave-bar"></span>
                </div>
              </div>
            </div>

            {/* Right side action buttons */}
            <div className="absolute right-3 bottom-20 flex flex-col items-center gap-5.5 z-10 bg-black/40 backdrop-blur-md py-4 px-2 rounded-2xl border border-white/5 shadow-xl">
              {/* Like */}
              <button onClick={() => handleLike(reel.id)} aria-label="Like reel" aria-pressed={!!reactions[reel.id]?.liked} className="flex flex-col items-center gap-1 active:scale-90 transition-transform">
                <span
                  className={`material-symbols-outlined text-[28px] transition-colors drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)] ${reactions[reel.id]?.liked ? "text-primary filter drop-shadow-[0_0_8px_rgba(255,255,255,0.5)]" : "text-white hover:text-primary"}`}
                  style={reactions[reel.id]?.liked ? { fontVariationSettings: "'FILL' 1" } : {}}
                >
                  favorite
                </span>
                <span className="text-white/80 text-[10px] font-bold tracking-tight">
                  {reactions[reel.id]?.count ?? 0}
                </span>
              </button>

              {/* Comment */}
              <button className="flex flex-col items-center gap-1 active:scale-90 transition-transform text-white hover:text-primary transition-colors">
                <span className="material-symbols-outlined text-[28px] drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">chat_bubble</span>
                <span className="text-white/80 text-[10px] font-bold tracking-tight">0</span>
              </button>

              {/* Share */}
              <button className="flex flex-col items-center gap-1 active:scale-90 transition-transform text-white hover:text-primary transition-colors">
                <span className="material-symbols-outlined text-[28px] drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">send</span>
              </button>

              {/* Delete Reel (Only for creator) */}
              {currentUser && currentUser.id === reel.userId && (
                <button
                  onClick={() => handleDeleteReel(reel.id)}
                  className="flex flex-col items-center gap-1 active:scale-90 transition-transform text-[#ff3040] hover:text-red-500"
                  title="Delete Reel"
                >
                  <span className="material-symbols-outlined text-[28px] drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">delete</span>
                </button>
              )}

              {/* Music disc animation */}
              <div className="w-9 h-9 rounded-full border border-primary/40 p-[1px] shadow-[0_0_12px_rgba(255,255,255,0.2)] overflow-hidden mt-1 animate-spin" style={{ animationDuration: "5s" }}>
                <img src={reel.userAvatar} alt="" className="w-full h-full object-cover rounded-full" />
              </div>
            </div>

            {/* Play/Pause indicator (shows briefly) */}
            {index === activeIndex && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                {/* Tap to play overlay is handled by video onClick */}
              </div>
            )}
          </div>
        ))}
        {more && <button type="button" onClick={loadMore} disabled={paging} className="snap-end p-4 text-primary">{paging ? "Loading…" : "Load more reels"}</button>}
      </div>

      {/* Navigation arrows (desktop) */}
      <div className="hidden md:flex fixed right-8 top-1/2 -translate-y-1/2 flex-col gap-2 z-20">
        <button onClick={() => scrollToReel("up")} disabled={activeIndex === 0}
          className="w-10 h-10 rounded-full bg-white/10 backdrop-blur-md flex items-center justify-center text-white hover:bg-white/20 disabled:opacity-30 transition-all">
          <span className="material-symbols-outlined">keyboard_arrow_up</span>
        </button>
        <button onClick={() => scrollToReel("down")} disabled={activeIndex === reels.length - 1}
          className="w-10 h-10 rounded-full bg-white/10 backdrop-blur-md flex items-center justify-center text-white hover:bg-white/20 disabled:opacity-30 transition-all">
          <span className="material-symbols-outlined">keyboard_arrow_down</span>
        </button>
      </div>
    </div>
  );
}
