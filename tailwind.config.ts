import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  future: {
    hoverOnlyWhenSupported: true,
  },
  theme: {
    extend: {
      colors: {
        terminal: {
          bg: "#0C0D0F",
          surface: "#131518",
          card: "#1A1D22",
          border: "#24272E",
          hover: "#1F232A",
          subtle: "#323640",
          muted: "#8E95A2",
          mutedStrong: "#7C8494",
          text: "#F3F4F6",
          accent: "#F59E0B",
          accentHover: "#FBBF24",
          bullish: "#10B981",
          bullishBg: "rgba(16, 185, 129, 0.12)",
          bearish: "#F43F5E",
          bearishBg: "rgba(244, 63, 94, 0.12)",
          neutral: "#F59E0B",
          neutralBg: "rgba(245, 158, 11, 0.12)",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "-apple-system", "sans-serif"],
        mono: [
          "var(--font-jetbrains-mono)",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
    },
  },
  plugins: [],
};

export default config;
