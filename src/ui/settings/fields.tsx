import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** A setting that is on or off, with a line about what it does. */
export function Switch({ label, help, checked, onChange }: {
  label: string; help?: ReactNode; checked: boolean; onChange: (checked: boolean) => void;
}) {
  const helpId = useId();
  const labelId = useId();
  return (
    <label className="setting">
      <span className="setting-text">
        <span id={labelId} className="setting-label">{label}</span>
        {help && <span id={helpId} className="setting-help">{help}</span>}
      </span>
      <input
        type="checkbox" role="switch" className="switch" checked={checked} aria-labelledby={labelId} aria-describedby={help ? helpId : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

/** A whole number, taken when Enter is pressed or the field is left. Anything else goes back, with a word why. */
export function NumberField({ label, unit, value, min, max, disabled, onCommit }: {
  label: string; unit: string; value: number; min: number; max: number; disabled?: boolean; onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const errorId = useId();
  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    const n = /^\d+$/.test(text) ? Number(text) : Number.NaN;
    setDraft(null);
    if (!(n >= min && n <= max)) {
      setError(true);
      return;
    }
    setError(false);
    if (n !== value) onCommit(n);
  };
  return (
    <div className="setting setting-number" data-disabled={disabled || undefined}>
      <label className="setting-text">
        <span className="setting-label">{label}</span>
        <input
          type="text" inputMode="numeric" className="number-input" aria-label={`${label} (${unit})`} disabled={disabled}
          value={draft ?? String(value)} aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined}
          onChange={(e) => { setDraft(e.target.value); setError(false); }} onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape' && draft !== null) {
              e.stopPropagation(); // the field gives up the change; the panel stays
              setDraft(null);
            }
          }}
        />
        <span className="setting-unit" aria-hidden="true">{unit}</span>
      </label>
      {error && <span id={errorId} className="setting-error">{`Enter a whole number from ${min} to ${max}`}</span>}
    </div>
  );
}

/**
 * A whole number on a slider. While it is dragged the slider keeps its own value and `onPreview` shows it on the page;
 * it is taken once, on the input's change event (the pointer let go, or an arrow key). The slider then shows its own
 * value until the stored one catches up, so older stored values arriving meanwhile do not make it jump back.
 */
export function RangeField({ label, unit, value, min, max, onPreview, onCommit }: {
  label: string; unit: string; value: number; min: number; max: number;
  onPreview: (value: number) => void; onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<{ value: number; taken: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef({ value, onCommit });
  latest.current = { value, onCommit };
  // The stored value caught up, or changed elsewhere after it was taken: the draft yields to it.
  useEffect(() => {
    setDraft((d) => (d && (d.value === value || d.taken) ? null : d));
  }, [value]);
  // React's onChange is the native input event; the native change event comes once, at the end of a drag.
  useEffect(() => {
    const el = input.current!;
    const onRelease = () => {
      const n = Number(el.value);
      if (n === latest.current.value) setDraft(null);
      else {
        setDraft({ value: n, taken: true });
        latest.current.onCommit(n);
      }
    };
    el.addEventListener('change', onRelease);
    return () => el.removeEventListener('change', onRelease);
  }, []);
  const shown = draft?.value ?? value;
  return (
    <label className="setting setting-range">
      <span className="setting-label">{label}</span>
      <input
        ref={input} type="range" className="range-input" min={min} max={max} step={1} value={shown}
        aria-label={label} aria-valuetext={`${shown}${unit}`}
        onChange={(e) => {
          const n = Number(e.target.value);
          setDraft({ value: n, taken: false });
          onPreview(n);
        }}
      />
      <span className="setting-unit" aria-hidden="true">{`${shown}${unit}`}</span>
    </label>
  );
}

/** One of a few values, side by side. */
export function Choice<T extends string | number>({ label, options, value, onChange }: {
  label: string; options: { value: T; label: string; name?: string }[]; value: T; onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="setting choice-row">
      <legend className="setting-label">{label}</legend>
      <span className="segmented">
        {options.map((o) => (
          <label key={String(o.value)} className="segment">
            <input
              type="radio" name={name} checked={o.value === value} aria-label={o.name ?? o.label}
              onChange={() => onChange(o.value)}
            />
            <span aria-hidden={o.name ? true : undefined}>{o.label}</span>
          </label>
        ))}
      </span>
    </fieldset>
  );
}
