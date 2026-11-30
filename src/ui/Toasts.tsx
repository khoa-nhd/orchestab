import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const SHOWN_FOR = 6_000;
const MAX = 5;

interface Toast { id: number; message: string }

const ToastContext = createContext<(message: string) => void>(() => {});

/** Shows a message for a few seconds. The function stays the same between renders. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const show = useCallback((message: string) => {
    const id = ++nextId.current;
    setToasts((list) => [...list.filter((t) => t.message !== message), { id, message }].slice(-MAX));
  }, []);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status">
        {toasts.map((t) => <ToastItem key={t.id} {...t} dismiss={dismiss} />)}
      </div>
    </ToastContext>
  );
}

function ToastItem({ id, message, dismiss }: Toast & { dismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => dismiss(id), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [id, dismiss]);
  return (
    <div className="toast" data-toast>
      <span>{message}</span>
      <button className="icon-button" aria-label="Dismiss" onClick={() => dismiss(id)}><X size={14} /></button>
    </div>
  );
}
