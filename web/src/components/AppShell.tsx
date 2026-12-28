"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/app/utils/supabase";
import Navbar from "./Navbar";
import { SiteFooter } from "./DesignSystem";
import { isAccountPage as isAccountRoute, safeReturnPath } from "@/app/utils/authNavigation";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const route = usePathname();
  const pathname = route.replace(/\/$/, "") || "/";
  const router = useRouter();
  const [sessionState, setSessionState] = useState<"loading" | "signed-in" | "signed-out" | "error">("loading");
  const isAccountPage = isAccountRoute(pathname);

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => { if (active) setSessionState("error"); }, 12000);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) { clearTimeout(timeout); setSessionState(session ? "signed-in" : "signed-out"); }
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (active) { clearTimeout(timeout); setSessionState(error ? "error" : data.session ? "signed-in" : "signed-out"); }
    }).catch(() => { if (active) { clearTimeout(timeout); setSessionState("error"); } });
    return () => { active = false; clearTimeout(timeout); subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!isAccountPage && sessionState === "signed-out") {
      const destination = pathname + window.location.search;
      router.replace("/login?next=" + encodeURIComponent(destination));
    }
    if ((pathname === "/login" || pathname === "/signup") && sessionState === "signed-in") {
      router.replace(safeReturnPath(new URLSearchParams(window.location.search).get("next")));
    }
  }, [isAccountPage, pathname, router, sessionState]);

  if (isAccountPage) return <div className="auth-site"><main id="main-content">{children}</main><SiteFooter account /></div>;
  if (sessionState !== "signed-in") return <main id="main-content" className="session-screen" aria-live="polite">
    <span className="auth-brand">Loop</span>
    <p>{sessionState === "error" ? "We couldn't restore your session. Check your connection and try again." : "Opening your Loop…"}</p>
    {sessionState === "error" && <button className="session-retry" onClick={() => window.location.reload()}>Try again</button>}
  </main>;
  return <Navbar>{children}</Navbar>;
}
