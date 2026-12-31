"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { CustomSelect } from "./CustomSelect";
import { useLanguage } from "./LanguageProvider";


export function CaptionFilter({ automatic, change }: { automatic: boolean; change: (on: boolean) => void }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const label = language==="ja"?"自動字幕":zh?"自动字幕":"Automatic captions";
  return <div className="caption-filter"><CustomSelect value={automatic?"all":"manual"} ariaLabel={label}
    onChange={v=>change(v==="all")} options={[
      {value:"manual",label:zh?"仅人工字幕":language==="ja"?"手動字幕のみ":"Manual only"},
      {value:"all",label:zh?"包含自动字幕":language==="ja"?"自動字幕を含む":"Include automatic"}
    ]}/></div>;
}

export function CaptionDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  const content = <section className="caption-sheet">
    <div className="channel-row"><h3>{title}</h3>
      <button className="button button-secondary" onClick={close}>{language === "ja" ? "閉じる" : zh ? "关闭" : "Close"}</button></div>
    {children}
  </section>;
  return <dialog className="caption-dialog" ref={dialog} aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === dialog.current) close(); }}>
    {content}
  </dialog>;
}
