import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css"
import { GlobalShortcuts } from "@/components/GlobalShortcuts";
import { ToastProvider } from "@/components/Toast";
import { COLOR_MODE_SCRIPT } from "@/lib/appearance";
import { getSiteUrl, getSiteUrlObject } from "@/lib/site-config";

const geistSans = localFont({
  src: [
    { path: "./fonts/geist/Geist-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/geist/Geist-Medium.woff2", weight: "500", style: "normal" },
    { path: "./fonts/geist/Geist-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "./fonts/geist/Geist-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-geist-sans",
  display: "swap",
  preload: false,
  fallback: ["system-ui", "Arial", "Helvetica", "sans-serif"],
});

const geistMono = localFont({
  src: [
    { path: "./fonts/geist/GeistMono-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/geist/GeistMono-Medium.woff2", weight: "500", style: "normal" },
    { path: "./fonts/geist/GeistMono-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "./fonts/geist/GeistMono-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-geist-mono",
  display: "swap",
  preload: false,
  fallback: ["SFMono-Regular", "Consolas", "Monaco", "monospace"],
});

const SITE_URL = getSiteUrl()
const SITE_DESCRIPTION = '从 Java 后端到 AI Agent，记录企业级 AI 落地、架构取舍与实战复盘的个人技术博客。'

export const viewport: Viewport = {
  colorScheme: 'light dark',
};

export const metadata: Metadata = {
  metadataBase: getSiteUrlObject(),
  title: {
    default: '晨启AI · AI 工程与技术博客',
    template: '%s · 晨启AI',
  },
  description: SITE_DESCRIPTION,
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  manifest: '/manifest.json',
  alternates: {
    types: {
      'application/rss+xml': '/feed.xml',
    },
  },
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    url: SITE_URL,
    siteName: '晨启AI',
    title: '晨启AI · AI 工程与技术博客',
    description: SITE_DESCRIPTION,
    images: [
      {
        url: '/icon-512.png',
        width: 512,
        height: 512,
        alt: '晨启AI',
      },
    ],
  },
  twitter: {
    card: 'summary',
    title: '晨启AI · AI 工程与技术博客',
    description: SITE_DESCRIPTION,
    images: ['/icon-512.png'],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: COLOR_MODE_SCRIPT }} /></head>
      <body className="min-h-full flex flex-col"><ToastProvider><GlobalShortcuts />{children}</ToastProvider></body>
    </html>
  )
}
