"use client";

import React, { useState } from "react";
import { HelpCircle } from "lucide-react";

export function MetricTooltip({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center align-middle ml-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onBlur={() => setOpen(false)}
        aria-label={`Подсказка: ${title}`}
        className="text-[#5F6673] hover:text-[#F59E0B] focus:outline-none transition-colors"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-56 sm:w-64 rounded-md border border-[#323640] bg-[#1A1D22] p-2.5 text-[11px] leading-relaxed text-[#E5E7EB] shadow-xl pointer-events-none"
        >
          <span className="block font-semibold text-[#F59E0B] mb-0.5">{title}</span>
          {text}
        </span>
      )}
    </span>
  );
}
