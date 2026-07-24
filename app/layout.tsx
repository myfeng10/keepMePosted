import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Window Seat — Live agent context",
  description:
    "Zoom from one long-running AI context window out to an army of agents, then talk to a live manager that understands their observable progress.",
  openGraph: {
    title: "Window Seat — See the whole agent army",
    description:
      "A live context control room for long-running multi-agent work.",
    type: "website",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "One context window branching into an army of agent context windows",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Window Seat — See the whole agent army",
    description:
      "A live context control room for long-running multi-agent work.",
    images: ["/og.png"],
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
