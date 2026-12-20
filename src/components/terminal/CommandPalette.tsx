"use client";

import React, { useEffect } from "react";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { DEFAULT_ASSETS } from "@/core/data/market-feed";

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSymbol: (symbol: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onSelectSymbol,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-end sm:items-start justify-center sm:pt-28 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#131518] border border-[#24272E] rounded-t-xl sm:rounded-lg w-full max-w-lg max-h-[85dvh] shadow-2xl overflow-hidden flex flex-col pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <Command className="w-full flex flex-col min-h-0">
          <div className="flex items-center px-3.5 border-b border-[#24272E] shrink-0">
            <Search className="h-4 w-4 text-[#5F6673] mr-2.5 shrink-0" />
            <Command.Input
              autoFocus
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="Найти монету (BTC, Solana, ETH...)"
              className="w-full bg-transparent py-3.5 sm:py-3 text-sm text-[#F3F4F6] placeholder-[#5F6673] focus:outline-none"
            />
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] font-mono text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] px-2 py-1 min-h-[32px] sm:min-h-0 sm:px-1.5 sm:py-0.5 rounded shrink-0"
            >
              ESC
            </button>
          </div>

          <Command.List className="flex-1 max-h-[60dvh] sm:max-h-72 overflow-y-auto p-1.5 terminal-panel-scroll">
            <Command.Empty className="p-6 text-center text-xs text-[#8E95A2]">
              Инструмент не найден.
            </Command.Empty>

            <Command.Group
              heading="Доступные пары"
              className="text-[11px] font-medium text-[#5F6673] px-2 py-1.5"
            >
              {DEFAULT_ASSETS.map((asset) => (
                <Command.Item
                  key={asset.symbol}
                  value={`${asset.name} ${asset.symbol}`}
                  onSelect={() => {
                    onSelectSymbol(asset.symbol);
                    onClose();
                  }}
                  className="flex items-center justify-between px-3 py-3 sm:px-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-md text-xs hover:bg-[#1A1D22] aria-selected:bg-[#1A1D22] cursor-pointer transition-colors group"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#F3F4F6] group-hover:text-[#F59E0B]">
                      {asset.symbol.replace("USDT", "")}
                    </span>
                    <span className="text-[#8E95A2]">{asset.name}</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#5F6673]">/USDT</span>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </Command>
      </div>
    </div>
  );
};
