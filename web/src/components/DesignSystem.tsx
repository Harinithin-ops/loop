"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const pages: Record<string, [string, string]> = {
  "/": ["Your daily loop", "Ideas, people, and moments worth coming back to."],
  "/explore": ["Find your next inspiration", "Discover people and perspectives beyond your feed."],
  "/messages": ["Messages", "A little space for the people you connect with."],
  "/reels": ["Reels", "Short films and everyday moments from the community."],
  "/ai-studio": ["Make room for a good idea", "A thoughtful set of tools for your next post."],
  "/profile": ["Your corner of Loop", "The things you make. The stories you share."],
};

export function PageHeading() {
  const route = usePathname();
  const pathname = route.length > 1 && route.endsWith("/") ? route.slice(0, -1) : route;
  const page = pages[pathname];
  if (!page) return null;
  return <div className="page-intro"><div><h1>{page[0]}</h1><p>{page[1]}</p></div>
    <Link href={pathname === "/explore" ? "/" : "/explore"} className="quiet-link">
      {pathname === "/explore" ? "Back to your feed" : "Explore community"} <span aria-hidden="true">↗</span>
    </Link>
  </div>;
}

export function SiteFooter({ account = false }: { account?: boolean }) {
  return <footer className="site-footer"><Link href="/" className="footer-brand">Loop<span>Stay curious. Stay connected.</span></Link>
    <nav aria-label="Footer">{account ? <><Link href="/login">Log in</Link><Link href="/signup">Sign up</Link><Link href="/forgot-password">Reset password</Link></> : <><Link href="/explore">Explore</Link><Link href="/ai-studio">AI Studio</Link><Link href="/profile">Your profile</Link></>}</nav>
    <small>© {new Date().getFullYear()} Loop</small>
  </footer>;
}

export function AuthShowcase() {
  return <aside className="auth-story" aria-label="Discover Loop">
    <Link href="/" className="auth-brand">Loop<span className="brand-dot" /></Link>
    <div className="auth-story-heading"><h2>A little more<br />human connection.</h2><p>Share what moves you. Find your people. Keep the conversation going.</p></div>
    <div className="auth-bento">
      <div className="auth-art"><img src="/images/post_art_1_1779191755679.png" alt="Creative artwork shared on Loop" /><span>A space for your perspective</span></div>
      <div className="auth-note"><span className="material-symbols-outlined" aria-hidden="true">forum</span><h3>Less distance.<br />More conversation.</h3><p>Connect with the people behind the posts.</p></div>
      <Link href="/explore" className="auth-discover"><span>Something new<br />is waiting.</span><span aria-hidden="true">↗</span></Link>
    </div>
  </aside>;
}

export function DiscoveryBento() {
  return <section className="discovery-bento" aria-label="Discover more on Loop">
    <Link href="/explore" className="bento-discover"><div><h2>Follow your curiosity.</h2><p>Fresh perspectives, just around the corner.</p><span className="bento-action">Explore the community ↗</span></div>
      <img src="/images/post_art_2_1779191772140.png" alt="" loading="lazy" />
    </Link>
    <Link href="/ai-studio" className="bento-studio"><span className="material-symbols-outlined" aria-hidden="true">auto_awesome</span><h3>A starting point<br />for your next idea.</h3><span className="bento-action">Open AI Studio ↗</span></Link>
  </section>;
}
