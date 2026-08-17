import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const incoming = await headers();
  const host = incoming.get("x-forwarded-host") || incoming.get("host") || "localhost:3000";
  const protocol = incoming.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  const image = `${protocol}://${host}/og-cartoon.png`;
  return {
    title: "Holdfast — Procedural Tower Defence",
    description: "Generate a sector, build for the threat, and hold the road in this tactical procedural tower defence game.",
    manifest: "/manifest.webmanifest",
    icons: { icon: "/favicon.svg", apple: "/favicon.svg" },
    openGraph: { title: "Holdfast", description: "Procedural tower defence. Every road is new territory.", images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title: "Holdfast", description: "Procedural tower defence. Every road is new territory.", images: [image] },
  };
}

export const viewport: Viewport = { themeColor: "#3978b8", width: "device-width", initialScale: 1, maximumScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
