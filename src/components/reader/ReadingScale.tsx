/**
 * One reading-scale control for every format.
 *
 * Collapsed it is just the current value (`18 px` / `125%`); clicking or
 * tabbing into it opens the slider, a numeric input and a preset menu. EPUB
 * edits the text size in pixels, PDF edits the page zoom percentage, but the
 * interaction is identical.
 */
import { useEffect, useId, useRef, useState } from 'react';
import './reading-scale.css';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** `px` or `%`, printed beside the numeric input. */
  unit: string;
  formatValue: (value: number) => string;
  /** Preset values for the dropdown menu, in the same unit as `value`. */
  presets?: number[];
  disabled?: boolean;
  decreaseLabel?: string;
  increaseLabel?: string;
  onDecrease?: () => void;
  onIncrease?: () => void;
  onChange: (value: number) => void;
  onReset?: () => void;
  resetLabel?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export default function ReadingScale({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  formatValue,
  presets,
  disabled = false,
  decreaseLabel,
  increaseLabel,
  onDecrease,
  onIncrease,
  onChange,
  onReset,
  resetLabel,
}: Props) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  // Clicking anywhere outside the control closes the popover and its menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (menuOpen) setMenuOpen(false);
      else setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, menuOpen]);

  // Opening the popover hands focus to the slider, so arrow keys already work
  // after a pointer click or a keyboard activation.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => sliderRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const commitDraft = () => {
    const parsed = Number.parseFloat(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clamp(parsed, min, max);
    setDraft(String(next));
    onChange(next);
  };

  return (
    <div className="rr-scale" ref={rootRef}>
      <button
        type="button"
        className="rr-scale__trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-popover`}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen(true)}
        onFocus={() => {
          if (!disabled) setOpen(true);
        }}
      >
        <span>{formatValue(value)}</span>
        <span className="rr-scale__caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open && (
        <div
          id={`${id}-popover`}
          className="rr-scale__popover"
          role="dialog"
          aria-label={label}
          onKeyDown={(event) => {
            if (
              event.key.startsWith('Arrow') ||
              event.key === 'Home' ||
              event.key === 'End' ||
              event.key === 'PageUp' ||
              event.key === 'PageDown'
            ) {
              event.stopPropagation();
            }
          }}
        >
          <div className="rr-scale__slider-row">
            {onDecrease && (
              <button
                type="button"
                className="rr-scale__step"
                aria-label={decreaseLabel ?? `${label} −`}
                disabled={disabled || value <= min}
                onClick={onDecrease}
              >
                <span aria-hidden="true">−</span>
              </button>
            )}
            <input
              ref={sliderRef}
              className="rr-scale__range"
              type="range"
              min={min}
              max={max}
              step={step}
              value={value}
              aria-label={label}
              aria-valuetext={formatValue(value)}
              disabled={disabled}
              onChange={(event) => onChange(Number(event.target.value))}
            />
            {onIncrease && (
              <button
                type="button"
                className="rr-scale__step"
                aria-label={increaseLabel ?? `${label} +`}
                disabled={disabled || value >= max}
                onClick={onIncrease}
              >
                <span aria-hidden="true">+</span>
              </button>
            )}
          </div>

          <div className="rr-scale__value-row">
            <input
              className="rr-scale__number"
              type="number"
              min={min}
              max={max}
              step={step}
              value={draft}
              aria-label={label}
              disabled={disabled}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitDraft}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitDraft();
                }
              }}
            />
            <span className="rr-scale__unit" aria-hidden="true">
              {unit}
            </span>

            {presets && presets.length > 0 && (
              <div className="rr-scale__menu-wrap">
                <button
                  type="button"
                  className="rr-scale__menu-trigger"
                  aria-label={label}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  disabled={disabled}
                  onClick={() => setMenuOpen((current) => !current)}
                >
                  <span aria-hidden="true">▾</span>
                </button>
                {menuOpen && (
                  <div className="rr-scale__menu" role="menu">
                    {presets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        role="menuitemradio"
                        aria-checked={preset === value}
                        className="rr-scale__menu-item"
                        onClick={() => {
                          onChange(preset);
                          setMenuOpen(false);
                        }}
                      >
                        <span>{formatValue(preset)}</span>
                        {preset === value && (
                          <span className="rr-scale__check" aria-hidden="true">
                            ✓
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {onReset && (
              <button
                type="button"
                className="rr-scale__reset"
                aria-label={resetLabel}
                title={resetLabel}
                onClick={onReset}
              >
                <span aria-hidden="true">↺</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
