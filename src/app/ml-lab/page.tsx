"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Header, NavTab } from "@/components/layout/Header";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import { ResearchHubView, ResearchTab } from "@/components/research/ResearchHubView";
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

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setIsSearchOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleTabChange = (tab: NavTab) => {
    if (tab === "research") return;
    router.push(tab === "terminal" ? "/" : `/?tab=${tab}`);
  };

  const handleResearchTabChange = (tab: ResearchTab) => {
    if (tab === "ml-lab") return;
    router.push("/?tab=backtest");
  };

  return (
    <div className="h-screen h-[100dvh] bg-[#0C0D0F] flex flex-col font-sans overflow-hidden">
      <Header
        activeTab="research"
        setActiveTab={handleTabChange}
        context={marketContext}
        onOpenSearch={() => setIsSearchOpen(true)}
      />

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <ResearchHubView activeTab="ml-lab" onTabChange={handleResearchTabChange} />
      </main>

      <MobileBottomNav activeTab="research" setActiveTab={handleTabChange} />

      <CommandPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectSymbol={(sym) => {
          setIsSearchOpen(false);
          router.push(`/?symbol=${encodeURIComponent(sym)}`);
        }}
        onNavigate={({ tab, botView, researchTab }) => {
          setIsSearchOpen(false);
          if (tab === "terminal") router.push("/");
          else if (tab === "bots") {
            const q =
              botView === "model-d"
                ? "paper"
                : botView === "breakout"
                  ? "breakout-paper"
                  : botView === "overview"
                    ? "comparison"
                    : botView || "comparison";
            router.push(`/?tab=${q}`);
          } else if (tab === "research") {
            router.push(researchTab === "ml-lab" ? "/?tab=ml-lab" : "/?tab=backtest");
          } else {
            router.push("/?tab=learn");
          }
        }}
      />
    </div>
  );
}
