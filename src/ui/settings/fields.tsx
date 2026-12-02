import { useId, useState, type ReactNode } from 'react';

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

/** A whole number on a slider, reported while it is dragged so the page shows the change live. */
export function RangeField({ label, unit, value, min, max, onChange }: {
  label: string; unit: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  return (
    <label className="setting setting-range">
      <span className="setting-label">{label}</span>
      <input
        type="range" className="range-input" min={min} max={max} step={1} value={value}
        aria-label={label} aria-valuetext={`${value}${unit}`}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="setting-unit" aria-hidden="true">{`${value}${unit}`}</span>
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
