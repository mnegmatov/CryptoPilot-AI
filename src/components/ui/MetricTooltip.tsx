"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { HelpCircle } from "lucide-react";

export function MetricTooltip({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; below: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const tipId = useId();

  const updateCoords = () => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(260, window.innerWidth - 24);
    const center = rect.left + rect.width / 2;
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, center - width / 2));
    const below = rect.top < 110;
    const top = below ? rect.bottom + 8 : rect.top - 8;
    setCoords({ top, left, below });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScrollOrResize = () => setOpen(false);
    const onClickOutside = (e: PointerEvent) => {
      if (btnRef.current && !btnRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    document.addEventListener("pointerdown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
      document.removeEventListener("pointerdown", onClickOutside);
    };
  }, [open]);

  return (
    <span className="relative inline-flex items-center align-middle ml-1">
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        aria-label={`Подсказка: ${title}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") {
            updateCoords();
            setOpen(true);
          }
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setOpen(false);
        }}
        className="p-1.5 -m-1 inline-flex items-center justify-center rounded text-[#7C8494] hover:text-[#F59E0B] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F59E0B] transition-colors"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && coords && (
        <span
          id={tipId}
          role="tooltip"
          style={{
            position: "fixed",
            left: coords.left,
            top: coords.top,
            transform: coords.below ? "none" : "translateY(-100%)",
            maxWidth: "min(260px, calc(100vw - 24px))",
          }}
          className="z-[80] w-[260px] rounded-md border border-[#323640] bg-[#1A1D22] p-2.5 text-[11px] leading-relaxed text-[#F3F4F6] shadow-2xl pointer-events-none"
        >
          <span className="block font-semibold text-[#F59E0B] mb-0.5">{title}</span>
          {text}
        </span>
      )}
    </span>
  );
}
