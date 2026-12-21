"use client";

import { createElement, useLayoutEffect, useRef, type ReactNode } from "react";
import { useSakugaMotion } from "./SakugaControls";
import { useLanguage } from "./LanguageProvider";

type Katana = HTMLElement & { value: string; close: (fx: boolean) => void };

export function CaptionFilter({ automatic, change }: { automatic: boolean; change: (on: boolean) => void }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const animated = useSakugaMotion();
  const ref = useRef<Katana>(null);
  const value = automatic ? "all" : "manual";
  const label = language === "ja" ? "自動字幕" : zh ? "自动字幕" : "Automatic captions";
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.value = value;
    const root = el.shadowRoot!;
    root.querySelector("button")?.setAttribute("aria-label", label + ": " + root.querySelector(".lbl")?.textContent);
    if (!root.querySelector("style[data-theme]")) {
      const style = document.createElement("style");
      style.dataset.theme = "app";
      style.textContent = ".trig,.opt{font:inherit;padding:9px 14px}.menu{position:absolute;inset:100% 0 auto}.opt:hover,.opt:focus-visible{background:var(--sk-soft);outline:1px solid var(--sk-ink);outline-offset:-3px}";
      root.append(style);
    }
    const outside = (e: Event) => { if (!e.composedPath().includes(el)) el.close(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [value, animated, label]);
  const options = [<option key="manual" value="manual">{language === "ja" ? "手動字幕のみ" : zh ? "仅人工字幕" : "Manual only"}</option>,
    <option key="all" value="all">{language === "ja" ? "自動字幕を含める" : zh ? "包含自动字幕" : "Include automatic"}</option>];
  if (!animated || !customElements.get("sakuga-select")) return <select className="caption-filter" name="captions" aria-label={label} value={value}
    onChange={e => change(e.target.value === "all")}>{options}</select>;
  return createElement("sakuga-select", { key: label, ref, name: "captions", className: "caption-filter",
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Escape") ref.current?.close(true); },
    onchange: (e: Event) => change((e.currentTarget as Katana).value === "all") }, options);
}

export function CaptionDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const animated = useSakugaMotion() && !!customElements.get("sakuga-popover");
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLElement & { open(): void }>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const el = scroll.current;
    if (el) {
      // The vendor demo menu has three fixed actions. Slot real, accessible
      // controls into its scroll instead, without interpolating remote HTML.
      const panel = el.shadowRoot!.querySelector(".pop")!;
      panel.removeAttribute("role");
      panel.replaceChildren(document.createElement("slot"));
      el.open();
      // A throttled WebView may skip the vendor's final frame.
      const settle = setTimeout(() => { (panel as HTMLElement).style.clipPath = ""; }, 500);
      return () => { clearTimeout(settle); modal.close(); };
    }
    return () => modal.close();
  }, [animated]);
  const content = <section className="caption-sheet">
    <div className="channel-row"><h3>{title}</h3>
      <button className="button button-secondary" onClick={close}>{language === "ja" ? "閉じる" : zh ? "关闭" : "Close"}</button></div>
    {children}
  </section>;
  return <dialog className="caption-dialog" ref={dialog} aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === dialog.current) close(); }}>
    {animated ? createElement("sakuga-popover", { ref: scroll }, content) : content}
  </dialog>;
}
