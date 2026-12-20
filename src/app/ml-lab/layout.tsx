import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "ML Lab — CryptoPilot AI",
  description:
    "Academic machine-learning research dashboard comparing naive persistence, linear regression, random forest, and LSTM next-hour cryptocurrency price forecasts.",
};

export default function MLLabLayout({ children }: { children: React.ReactNode }) {
  return children;
}
