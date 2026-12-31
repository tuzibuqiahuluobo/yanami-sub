"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "./LanguageProvider";
export function Hint({ label, hint }: { label: string; hint: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const keepOpen = () => window.clearTimeout(closeTimer.current);
  const closeSoon = () => {
    keepOpen();
    closeTimer.current = window.setTimeout(()=>setOpen(false), 150);
  };
  useLayoutEffect(() => {
    if (!open || !button.current || !tip.current) return;
    const anchor = button.current;
    const bubble = tip.current;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      bubble.style.visibility = rect.bottom > 0 && rect.top < innerHeight ? "" : "hidden";
      const top = rect.top - bubble.offsetHeight - 8;
      bubble.style.top = `${top >= 8 ? top : Math.min(rect.bottom + 8, innerHeight - bubble.offsetHeight - 8)}px`;
      bubble.style.left = `${Math.max(8, Math.min(rect.left + (rect.width - bubble.offsetWidth) / 2,
        innerWidth - bubble.offsetWidth - 8))}px`;
    };
    const outside = (event: PointerEvent) => { if (event.target !== anchor && !bubble.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", escape, true);
    bubble.showPopover();
    position();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("keydown", escape, true);
      keepOpen();
      bubble.hidePopover();
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open]);
  return <span className="ui-help static-help">
    <button ref={button} type="button" aria-label={label} aria-describedby={id}
      onPointerEnter={event => { if (event.pointerType === "mouse") { keepOpen(); setOpen(true); } }}
      onPointerLeave={event => { if (event.pointerType === "mouse" && !event.currentTarget.matches(":focus-visible")) closeSoon(); }}
      onFocus={() => { keepOpen(); setOpen(true); }} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}
      onKeyDown={event => { if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); } }}>?</button>
    <span ref={tip} id={id} role="tooltip" onPointerEnter={keepOpen} onPointerLeave={closeSoon} className="static-help-tip" popover="manual">{hint}</span>
  </span>;
}

export function FieldHelp({ label, hint }: { label: string; hint: string }) {
  const { language } = useLanguage();
  return <span className="field-with-help">
    <span>{label}</span>
    <Hint label={language === "ja" ? `${label}説明` : language === "en" ? `Help: ${label}` : `${label}说明`} hint={hint} />
  </span>;
}
