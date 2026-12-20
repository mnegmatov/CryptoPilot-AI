import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "cyrillic"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#0C0D0F",
};

export const metadata: Metadata = {
  title: "CryptoPilot — Терминал анализа и сигналов",
  description:
    "Криптовалютный терминал с детерминированными сигналами, расчётом риска, авто-стратегиями, бэктестом и ML-прогнозами.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "CryptoPilot",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ru"
      className={`dark ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-[100dvh] bg-[#0C0D0F] text-[#F3F4F6] font-sans antialiased selection:bg-amber-500/20 selection:text-amber-300">
        {children}
        <Toaster
          position="bottom-right"
          theme="dark"
          toastOptions={{
            style: {
              background: "#131518",
              border: "1px solid #24272E",
              color: "#F3F4F6",
              borderRadius: "6px",
              fontFamily: "var(--font-inter), system-ui, sans-serif",
            },
          }}
        />
      </body>
    </html>
  );
}
