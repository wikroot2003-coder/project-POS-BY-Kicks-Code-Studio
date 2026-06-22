import { useEffect, useRef } from "react";

type ScanHandler = (code: string) => void;

type BarcodeScannerOptions = {
  minLength?: number;
  maxKeyInterval?: number;
  ignoreWhenInputFocused?: boolean;
  enabled?: boolean;
};

/**
 * Listen for barcode-scanner input on the page.
 *
 * Most USB / Bluetooth barcode scanners behave as HID keyboards: they type the
 * scanned characters very fast and finish with Enter. This hook buffers
 * keypresses, requires them to arrive within `maxKeyInterval` ms of each other,
 * and fires `onScan` when Enter is pressed and the buffer is long enough.
 *
 * Manual typing is filtered out because human key intervals are well above
 * 50ms; scanners typically deliver characters within 5–20ms.
 */
export function useBarcodeScanner(onScan: ScanHandler, options?: BarcodeScannerOptions) {
  const handlerRef = useRef(onScan);
  useEffect(() => {
    handlerRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (options?.enabled === false) return;
    const minLength = options?.minLength ?? 4;
    const maxKeyInterval = options?.maxKeyInterval ?? 50;
    const ignoreWhenInputFocused = options?.ignoreWhenInputFocused ?? true;

    let buffer = "";
    let lastKeyTime = 0;

    function isEditableTarget(target: EventTarget | null): boolean {
      if (!ignoreWhenInputFocused) return false;
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (el.isContentEditable) return true;
      return false;
    }

    function handleKey(e: KeyboardEvent) {
      if (isEditableTarget(e.target)) return;
      const now = Date.now();
      const interval = now - lastKeyTime;
      lastKeyTime = now;

      if (e.key === "Enter") {
        const code = buffer;
        buffer = "";
        if (code.length >= minLength) {
          e.preventDefault();
          handlerRef.current(code);
        }
        return;
      }

      if (interval > maxKeyInterval && buffer.length > 0) {
        buffer = "";
      }

      if (e.key.length === 1) {
        buffer += e.key;
      }
    }

    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [options?.enabled, options?.ignoreWhenInputFocused, options?.maxKeyInterval, options?.minLength]);
}
