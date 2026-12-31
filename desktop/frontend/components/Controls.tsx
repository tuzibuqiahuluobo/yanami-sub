"use client";
import { createContext, useContext, useId, useRef, useSyncExternalStore, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { subscribePreferences, uiValue } from "@/lib/preferences";

const animations = createContext(false);
const reduced = "(prefers-reduced-motion: reduce)";

function subscribe(callback: () => void) {
  const media = matchMedia(reduced);
  const unsubscribe = subscribePreferences(callback);
  media.addEventListener("change", callback);
  return () => { media.removeEventListener("change", callback); unsubscribe(); };
}
export function UiMotion({ children }: {children: ReactNode}) {
  const enabled = useSyncExternalStore(subscribe, () =>
    uiValue<{ animations?: boolean }>("appearance", {}).animations !== false && !matchMedia(reduced).matches, () => false);
  return <MotionConfig reducedMotion={enabled ? "never" : "always"}><animations.Provider value={enabled}>{children}</animations.Provider></MotionConfig>;
}
export function useUiMotion() { return useContext(animations); }
type TextProps = ComponentPropsWithoutRef<"input"> & { label?: string };
export function UiText({ label, ...props }: TextProps) {
  return <input {...props} aria-label={props["aria-label"] ?? label} />;
}
export function UiRange({ label, value, min, max, step = 1, onValue, onCommit, className = "", name, id, disabled }: {
  label: string; value: number; min: number; max: number; step?: number;
  onValue: (value: number) => void; onCommit?: (value: number) => void;
  className?: string; name?: string; id?: string; disabled?: boolean;
}) {
  const changed = useRef(false);
  const commit = (input: HTMLInputElement) => {
    if (!changed.current) return;
    changed.current = false;
    onCommit?.(input.valueAsNumber);
  };
  return <div className="ui-range-fallback"><input id={id} type="range" aria-label={label} value={value} min={min} max={max} step={step}
    className={className} name={name} disabled={disabled} style={{ "--sound-volume": `${value}%` } as CSSProperties}
    onChange={event => { changed.current = true; onValue(event.currentTarget.valueAsNumber); }}
    onPointerUp={e=>commit(e.currentTarget)} onPointerCancel={e=>commit(e.currentTarget)}
    onKeyUp={e=>commit(e.currentTarget)} onBlur={e=>commit(e.currentTarget)} />
    <output aria-hidden="true">{value}%</output></div>;
}

export function UiCheck({ checked, onChecked, children, disabled, className = "", name }: {
  checked: boolean; onChecked: (checked: boolean) => void; children: ReactNode;
  disabled?: boolean; className?: string; name?: string;
}) {
  return <label className={`ui-check-static ${className}`}><input type="checkbox" name={name} checked={checked} disabled={disabled}
    onChange={event => onChecked(event.currentTarget.checked)} />{children}</label>;
}
export function UiButton({ variant = "primary", compact, type = "button", disabled, busy, onClick, children, className = "" }: {
  variant?: "primary" | "secondary"; compact?: boolean; type?: "button" | "submit";
  disabled?: boolean; busy?: boolean; className?: string; children: ReactNode;
  onClick?: (done: () => void) => void;
}) {
  const classes = `${compact ? " button-compact" : ""} ${className}`;
  return <button type={type} className={`button button-${variant}${classes}`} aria-busy={busy}
    disabled={disabled || busy} onClick={event => {
      const button = event.currentTarget;
      onClick?.(() => {
        if (button.isConnected && !button.closest('[data-motion="off"]') && !matchMedia(reduced).matches)
          button.animate([{opacity:.7},{opacity:1}],{duration:160});
      });
    }}>{children}</button>;
}
export function UiToggle({ label, checked, disabled = false, onChecked }: {
  label: string; checked: boolean; disabled?: boolean; onChecked: (checked: boolean) => void;
}) {
  return <label className="sound-switch">
    <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled}
      onChange={event => onChecked(event.currentTarget.checked)} />
    <span className="sound-switch-track" aria-hidden="true" />
  </label>;
}

export function UiRadio({ label, options, value, onValue, disabled = false }: {
  label: string; options: { value: string; label: string }[]; value: string; onValue: (value: string) => void; disabled?: boolean;
}) {
  const name = useId();
  return <div role="radiogroup" aria-label={label} className="ui-radio">{options.map(o=>
    <label key={o.value}><input type="radio" name={name} checked={value===o.value} disabled={disabled} onChange={()=>onValue(o.value)}/>{o.label}</label>)}</div>;
}
