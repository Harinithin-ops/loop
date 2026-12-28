const accountPages = new Set(["/login", "/signup", "/forgot-password", "/reset-password"]);

export function isAccountPage(pathname: string) {
  return accountPages.has(pathname.replace(/\/$/, "") || "/");
}

export function safeReturnPath(value: string | null) {
  if (!value?.startsWith("/") || /[\s\\]/.test(value)) return "/";
  try {
    const target = new URL(value, "https://loop.invalid");
    if (target.origin !== "https://loop.invalid" || isAccountPage(target.pathname)) return "/";
    return target.pathname + target.search + target.hash;
  } catch {
    return "/";
  }
}
