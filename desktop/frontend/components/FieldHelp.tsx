"use client";

import { CircleHelp } from "lucide-react";
import { createElement } from "react";
import { useLanguage } from "./LanguageProvider";

export function Hint({ label, hint }: { label: string; hint: string }) {
  return createElement("sakuga-tooltip", { text: hint, label, className: "sakuga-help" },
    <CircleHelp size={15} aria-hidden="true" />);
}

export function FieldHelp({ label, hint }: { label: string; hint: string }) {
  const { language } = useLanguage();
  return <span className="field-with-help">
    <span>{label}</span>
    <Hint label={language === "en" ? `Help: ${label}` : `${label}说明`} hint={hint} />
  </span>;
}
