// Small tactile and visual confirmations for the app pages.
//   triggerHaptic(kind)  a short vibration on phones that support it (silent elsewhere and with reduced motion)
//   showToast(text)      a brief message at the bottom of the screen; <Toaster /> renders them
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, CircleAlert } from "lucide-react";

const patterns = { light: 8, medium: 14, success: [10, 40, 10], error: [30, 40, 30] } as const;
export type Haptic = keyof typeof patterns;

export function triggerHaptic(kind: Haptic) {
  if (typeof navigator === "undefined" || !("vibrate" in navigator)) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const pattern = patterns[kind];
  navigator.vibrate(typeof pattern === "number" ? pattern : [...pattern]);
}

type Toast = { id: number; text: string; tone: "success" | "error" };
let push: ((toast: Omit<Toast, "id">) => void) | null = null;

/** Shows a short confirmation, and buzzes to match. */
export function showToast(text: string, tone: Toast["tone"] = "success") {
  triggerHaptic(tone);
  push?.({ text, tone });
}

const SHOWN_MS = 2600;

export function Toaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    let next = 0;
    push = (toast) => {
      const id = ++next;
      setToasts((list) => [...list.slice(-2), { ...toast, id }]); // at most three on screen
      setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), SHOWN_MS);
    };
    return () => { push = null; };
  }, []);
  return (
    <div className="toaster" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.p
            key={toast.id}
            layout
            className={`toast toast-${toast.tone}`}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.25, ease: [0.16, 1, 0.3, 1] } }}
            exit={{ opacity: 0, y: 6, transition: { duration: 0.14, ease: [0.25, 0.46, 0.45, 0.94] } }}
          >
            {toast.tone === "success" ? <Check size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
            {toast.text}
          </motion.p>
        ))}
      </AnimatePresence>
    </div>
  );
}
