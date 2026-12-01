import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

const SHOWN_FOR = 6_000;
const UNDO_FOR = 8_000;
const MAX = 5;
const MAX_UNDO = 3;

interface Toast { id: number; message: string; undo?: () => void }
interface Toasts {
  show: (message: string) => void;
  /** Shows a message with an Undo button; gives what `dismiss` takes. */
  showUndo: (message: string, undo: () => void) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<Toasts>({ show: () => {}, showUndo: () => 0, dismiss: () => {} });

/** Shows a message for a few seconds. The function stays the same between renders. */
export const useToast = () => useContext(ToastContext).show;
export const useToasts = () => useContext(ToastContext);

/** The latest of each kind: notices do not push Undo away. */
function latest(list: Toast[]): Toast[] {
  const kept = new Set([...list.filter((t) => !t.undo).slice(-MAX), ...list.filter((t) => t.undo).slice(-MAX_UNDO)]);
  return list.filter((t) => kept.has(t));
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const show = useCallback((message: string) => {
    const id = ++nextId.current;
    setToasts((list) => latest([...list.filter((t) => t.undo || t.message !== message), { id, message }]));
  }, []);
  const showUndo = useCallback((message: string, undo: () => void) => {
    const id = ++nextId.current;
    setToasts((list) => latest([...list, { id, message, undo }]));
    return id;
  }, []);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const value = useMemo(() => ({ show, showUndo, dismiss }), [show, showUndo, dismiss]);
  return (
    <ToastContext value={value}>
      {children}
      <div className="toasts" role="status">
        {toasts.map((t) => <ToastItem key={t.id} {...t} dismiss={dismiss} />)}
      </div>
    </ToastContext>
  );
}

function ToastItem({ id, message, undo, dismiss }: Toast & { dismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const left = useRef(undo ? UNDO_FOR : SHOWN_FOR);
  const waits = hovered || focused;
  useEffect(() => {
    if (waits) return undefined;
    const started = Date.now();
    const timer = setTimeout(() => dismiss(id), left.current);
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [id, dismiss, waits]);
  return (
    <div
      className="toast" data-toast onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    >
      <span>{message}</span>
      {undo && (
        <button
          className="button"
          onClick={() => {
            dismiss(id);
            undo();
          }}
        >
          Undo
        </button>
      )}
      <button className="icon-button" aria-label="Dismiss" onClick={() => dismiss(id)}><X size={14} /></button>
    </div>
  );
}
