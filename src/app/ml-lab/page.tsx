"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Header } from "@/components/layout/Header";
import { MLLabView } from "@/components/ml-lab/MLLabView";
import { CommandPalette } from "@/components/terminal/CommandPalette";
import { MarketContextData } from "@/core/types";

export default function MLLabPage() {
  const router = useRouter();
  const [marketContext, setMarketContext] = useState<MarketContextData | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/market")
      .then((res) => res.json())
      .then((data) => {
        if (active && data.success && data.context) {
          setMarketContext(data.context);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleTabChange = (
    tab: "terminal" | "backtest" | "paper" | "breakout-paper" | "cross20" | "ml-lab"
  ) => {
    if (tab === "ml-lab") return;
    router.push(tab === "terminal" ? "/" : `/?tab=${tab}`);
  };

  return (
    <div className="h-screen bg-[#080B10] flex flex-col font-sans overflow-hidden">
      <Header
        activeTab="ml-lab"
        setActiveTab={handleTabChange}
        context={marketContext}
        onOpenSearch={() => setIsSearchOpen(true)}
      />

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <MLLabView />
      </main>

      <CommandPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectSymbol={() => {
          setIsSearchOpen(false);
          router.push("/");
        }}
      />
    </div>
  );
}
