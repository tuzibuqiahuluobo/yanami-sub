"use client";

import { createContext, createElement, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from "react";
import { subscribePreferences, uiValue } from "@/lib/preferences";

const animations = createContext(false);
const components = ["sakuga-tooltip", "sakuga-input", "sakuga-slider", "sakuga-checkbox"];
const reduced = "(prefers-reduced-motion: reduce)";

function subscribe(callback: () => void) {
  const media = matchMedia(reduced);
  const unsubscribe = subscribePreferences(callback);
  let active = true;
  media.addEventListener("change", callback);
  void Promise.all(components.map(name => customElements.whenDefined(name))).then(() => { if (active) callback(); });
  return () => { active = false; media.removeEventListener("change", callback); unsubscribe(); };
}

export function SakugaMotion({ children }: { children: ReactNode }) {
  const enabled = useSyncExternalStore(subscribe, () =>
    uiValue<{ animations?: boolean }>("appearance", {}).animations !== false && !matchMedia(reduced).matches &&
    components.every(name => Boolean(customElements.get(name))), () => false);
  return <animations.Provider value={enabled}>{children}</animations.Provider>;
}

export function useSakugaMotion() { return useContext(animations); }

type TextProps = ComponentPropsWithoutRef<"input"> & { label?: string };
type InputControl = HTMLElement & { value: string };

export function SakugaText({ label, ...props }: TextProps) {
  const animated = useSakugaMotion();
  const element = useRef<InputControl>(null);
  const type = props.type ?? "text";
  // Native validation and autocomplete lists need a light-DOM input.
  const useVendor = animated && !props.required && !props.pattern && !props.list &&
    ["text", "email", "search", "url", "tel", "password"].includes(type);
  useLayoutEffect(() => {
    const host = element.current;
    const input = host?.shadowRoot?.querySelector("input");
    if (!input || !host) return;
    if (input.type !== type) input.type = type;
    if (props.value != null && host.value !== String(props.value)) host.value = String(props.value);
    input.readOnly = Boolean(props.readOnly);
    input.inputMode = props.inputMode ?? "";
    if (props.spellCheck != null) input.spellcheck = props.spellCheck !== false && props.spellCheck !== "false";
    if (props.maxLength == null) input.removeAttribute("maxlength"); else input.maxLength = props.maxLength;
    input.setAttribute("aria-invalid", String(props["aria-invalid"] ?? false));
  }, [useVendor, type, props.value, props.readOnly, props.inputMode, props.spellCheck, props.maxLength, props["aria-invalid"]]);
  const name = label ?? props["aria-label"] ?? props.placeholder;
  if (!useVendor) return <input {...props} aria-label={props["aria-label"] ?? label} />;
  return createElement("sakuga-input", {
    ref: element, id: props.id, name: props.name, label: name, type,
    placeholder: props.placeholder, autocomplete: props.autoComplete,
    className: ["sakuga-text", props.className].filter(Boolean).join(" "),
    "aria-invalid": props["aria-invalid"],
    disabled: Boolean(props.disabled),
    onInput: props.onChange, onKeyDown: props.onKeyDown,
  });
}

export function SakugaRange({ label, value, min, max, step = 1, onValue, onCommit, className = "", name, id, disabled }: {
  label: string; value: number; min: number; max: number; step?: number;
  onValue: (value: number) => void; onCommit?: (value: number) => void;
  className?: string; name?: string; id?: string; disabled?: boolean;
}) {
  const animated = useSakugaMotion();
  // Read every input event for the preview; only the change event commits when supplied.
  if (animated) return createElement("sakuga-slider", {
    label, value: String(value), min: String(min), max: String(max), step: String(step), unit: "%",
    className: `sakuga-range ${className}`, name, id, disabled: Boolean(disabled),
    onInput: (event: React.FormEvent<InputControl>) => onValue(Number(event.currentTarget.value)),
    onchange: (event: Event) => onCommit?.(Number((event.currentTarget as InputControl).value)),
  });
  return <div className="sakuga-range-fallback"><input id={id} type="range" aria-label={label} value={value} min={min} max={max} step={step}
    className={className} name={name} disabled={disabled} style={{ "--sound-volume": `${value}%` } as CSSProperties}
    onChange={event => { const next = event.currentTarget.valueAsNumber; onValue(next); onCommit?.(next); }} />
    <output aria-hidden="true">{value}%</output></div>;
}

export function SakugaCheck({ checked, onChecked, children, disabled, className = "", name }: {
  checked: boolean; onChecked: (checked: boolean) => void; children: ReactNode;
  disabled?: boolean; className?: string; name?: string;
}) {
  const animated = useSakugaMotion();
  if (animated) return createElement("sakuga-checkbox", {
    checked, disabled: Boolean(disabled), className: `sakuga-check ${className}`, name,
    onchange: (event: Event) => onChecked((event.currentTarget as HTMLElement & { checked: boolean }).checked),
  }, children);
  return <label className={`sakuga-check-static ${className}`}><input type="checkbox" name={name} checked={checked} disabled={disabled}
    onChange={event => onChecked(event.currentTarget.checked)} />{children}</label>;
}
