import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import AppShell from "@/components/AppShell";
import { ThemeProvider } from "@/app/utils/ThemeProvider";
import ErrorBoundary from "@/components/ErrorBoundary";
import NetworkStatus from "@/components/NetworkStatus";
import AppInitializer from "@/components/AppInitializer";
import MessageToast from "@/components/MessageToast";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";

const geist = localFont({ src: "./fonts/GeistVF.woff", variable: "--font-inter", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  title: "Loop - AI Assisted Social Media",
  description: "A premium creator platform combining social discovery, messaging, and intelligent AI tools.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Material Symbols are shared by all App Router pages. */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap" rel="stylesheet" />
        {/* Prevent Android WebView from caching stale pages */}
        <meta httpEquiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
        <meta httpEquiv="Pragma" content="no-cache" />
        <meta httpEquiv="Expires" content="0" />
        {/* Prevent tap highlight on Android */}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="theme-color" content="#000000" />
      </head>
      <body className={`${geist.variable} font-sans antialiased`}>
        <a href="#main-content" className="skip-link">Skip to content</a>
        <ErrorBoundary>
          <ThemeProvider>
            <NetworkStatus>
              <AppInitializer />
              {/* Register Service Worker for Web Push — client-side only */}
              <ServiceWorkerRegistrar />
              {/* Global in-app message toast — rendered on every page */}
              <MessageToast />
              <AppShell>{children}</AppShell>
            </NetworkStatus>
          </ThemeProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
