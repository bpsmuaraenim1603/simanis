import type { Metadata } from "next";
import { Geist, Geist_Mono, Poppins } from "next/font/google";
import "./globals.css";
import "./mobile.css";
import {MobileSetup} from "@/src/components/MobileField";
import { Providers } from "./providers/HeroUIProvider";
import { Toaster } from "react-hot-toast";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-poppins",
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "SIMANIS",
  description: "Siap Membantu & Melayani",
  manifest: "/manifest.webmanifest",
  appleWebApp: {capable:true,title:"SIMANIS",statusBarStyle:"default"},
  icons: {
    apple: "/simanis-180.png",
    icon: "/favico.ico",
  }
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content" />
      </head>
      <body
        className={`${poppins.variable} ${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <MobileSetup/>
        <Providers>
        {children}
        </Providers>
        <Toaster position="top-center" reverseOrder={false} toastOptions={{ style: { color: "rgb(var(--ui-ink))", background: "rgb(var(--ui-surface))", border: "1px solid rgb(var(--ui-line))" } }}></Toaster>
      </body>
    </html>
  );
}
