"use client";

import React from "react";
import { BarChart3, BookOpen, Terminal, Zap } from "lucide-react";
import type { NavTab } from "./Header";

interface MobileBottomNavProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
}

const ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: "terminal", label: "Терминал", Icon: Terminal },
  { id: "bots", label: "Боты", Icon: Zap },
  { id: "research", label: "Тесты", Icon: BarChart3 },
  { id: "learn", label: "Справка", Icon: BookOpen },
];

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  setActiveTab,
}) => {
  return (
    <nav
      aria-label="Нижняя навигация"
      className="md:hidden grid grid-cols-4 border-t border-[#24272E] bg-[#0C0D0F]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] shrink-0 z-40 w-full min-w-0"
    >
      {ITEMS.map(({ id, label, Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            aria-current={isActive ? "page" : undefined}
            onClick={() => setActiveTab(id)}
            className={`relative min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] transition-colors active:scale-95 ${
              isActive
                ? "text-[#F59E0B] font-semibold"
                : "text-[#8E95A2] hover:text-[#F3F4F6] font-medium"
            }`}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 inset-x-4 h-[2px] rounded-b bg-[#F59E0B]"
              />
            )}
            <Icon className="h-[18px] w-[18px] shrink-0" />
            <span className="leading-none truncate max-w-full px-1">{label}</span>
          </button>
        );
      })}
    </nav>
  );
};
