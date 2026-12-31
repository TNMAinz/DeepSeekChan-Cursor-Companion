import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AlertIcon, CheckIcon, ChevronDownIcon } from "./icons";

/** Bundled DeepSeek-whale artwork shared by the slider handles and theme swatches. */
export const WHALE_ART_URL = `${import.meta.env.BASE_URL || "/"}DeepSeek-Whale.svg`;

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? "is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-thumb" />
    </button>
  );
}

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  minLabel?: string;
  maxLabel?: string;
  disabled?: boolean;
  description?: ReactNode;
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = (v) => String(v),
  minLabel,
  maxLabel,
  disabled = false,
  description,
}: SliderProps) {
  const id = useId();
  const clamped = Math.min(max, Math.max(min, value));
  const percent = max === min ? 0 : ((clamped - min) / (max - min)) * 100;
  const [dragging, setDragging] = useState(false);
  const [direction, setDirection] = useState<"left" | "right" | null>(null);
  const lastValueRef = useRef(clamped);
  const directionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    lastValueRef.current = clamped;
  }, [clamped]);

  useEffect(() => {
    if (!dragging) return;
    const release = () => setDragging(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [dragging]);

  useEffect(
    () => () => {
      if (directionTimerRef.current !== null) window.clearTimeout(directionTimerRef.current);
    },
    [],
  );

  const handleChange = (next: number) => {
    const previous = lastValueRef.current;
    if (next !== previous) {
      setDirection(next > previous ? "right" : "left");
      lastValueRef.current = next;
      if (directionTimerRef.current !== null) window.clearTimeout(directionTimerRef.current);
      directionTimerRef.current = window.setTimeout(() => {
        directionTimerRef.current = null;
        setDirection(null);
      }, 420);
    }
    onChange(next);
  };

  return (
    <div
      className={`slider-field ${disabled ? "is-disabled" : ""} ${dragging ? "is-adjusting" : ""}`}
    >
      <div className="slider-head">
        <label htmlFor={id} className="slider-label">
          {label}
        </label>
        <output htmlFor={id} className="value-chip">
          {format(clamped)}
        </output>
      </div>
      <div
        className={`range-shell ${dragging ? "is-dragging" : ""}`}
        data-dragging={dragging ? "true" : "false"}
        data-dir={direction ?? undefined}
        style={{ "--fill": `${percent}%`, "--fill-ratio": String(percent / 100) } as CSSProperties}
      >
        <div className="range-track" aria-hidden="true">
          <span className="range-rail" />
          <span className="range-fill" />
          <span className="whale-thumb" style={{ left: `${percent}%` }}>
            <span className="whale-wake" />
            <span className="whale-bubble whale-bubble-a" />
            <span className="whale-bubble whale-bubble-b" />
            <span className="whale-bubble whale-bubble-c" />
            <span className="whale-rig">
              <img className="whale-art" src={WHALE_ART_URL} alt="" draggable={false} />
            </span>
          </span>
        </div>
        <input
          id={id}
          className="range"
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          disabled={disabled}
          aria-label={label}
          aria-valuetext={format(clamped)}
          onPointerDown={() => {
            if (!disabled) setDragging(true);
          }}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onBlur={() => setDragging(false)}
          onChange={(event) => handleChange(Number(event.target.value))}
        />
      </div>
      {(minLabel || maxLabel) && (
        <div className="slider-limits" aria-hidden="true">
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
      {description && <p className="slider-description">{description}</p>}
    </div>
  );
}

export function SettingRow({
  title,
  description,
  children,
  className = "",
  htmlFor,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={`setting-row ${className}`}>
      <div className="setting-copy">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="setting-title">
            {title}
          </label>
        ) : (
          <div className="setting-title">{title}</div>
        )}
        {description && <div className="setting-description">{description}</div>}
      </div>
      {children !== undefined && <div className="setting-control">{children}</div>}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <div className={`segmented ${disabled ? "is-disabled" : ""}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            title={option.hint}
            className={`segment ${selected ? "is-selected" : ""}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  id,
  disabled = false,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <div className={`select-wrap ${disabled ? "is-disabled" : ""}`}>
      <select
        id={id}
        className="select"
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDownIcon className="select-chevron" width={16} height={16} />
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "soft";

export function Button({
  children,
  variant = "secondary",
  icon,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  icon?: ReactNode;
}) {
  return (
    <button type="button" className={`btn btn-${variant} ${className}`} {...rest}>
      {icon && <span className="btn-icon">{icon}</span>}
      <span>{children}</span>
    </button>
  );
}

export function Card({
  title,
  eyebrow,
  description,
  children,
  className = "",
  icon,
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  icon?: ReactNode;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || eyebrow) && (
        <header className="card-head">
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          <div className="card-title-row">
            {icon && <span className="card-icon">{icon}</span>}
            {title && <h2 className="card-title">{title}</h2>}
          </div>
          {description && <p className="card-description">{description}</p>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Notice({
  tone = "info",
  children,
  action,
  icon,
}: {
  tone?: "info" | "warn" | "error" | "success";
  children: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  const fallbackIcon =
    tone === "success" ? <CheckIcon width={17} height={17} /> : <AlertIcon width={17} height={17} />;
  return (
    <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <span className="notice-icon">{icon ?? fallbackIcon}</span>
      <div className="notice-copy">{children}</div>
      {action && <div className="notice-action">{action}</div>}
    </div>
  );
}

export function Chip({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: "default" | "accent" | "warn" | "success" | "muted";
}) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}
