import { useEffect, useRef, useState } from "react";

// CI-11 (Aurora-Tiefenprüfung Termin, 24.12.2026): Ein verlassenes Formular darf am Ladentablet nicht mit den Angaben
// des vorigen Kunden stehen bleiben. Gemessen wird an der Uhrzeit, nicht an der Zahl der Ticks: Schläft das Tablet ein,
// laufen Zeitgeber nicht weiter, die Uhr schon.
export const LEERLAUF_FRAGE_MS = 3 * 60 * 1000;
export const LEERLAUF_LEEREN_MS = LEERLAUF_FRAGE_MS + 30 * 1000;

/** Meldet, ob nach „Noch da?“ gefragt werden soll, und ruft danach einmal `onAblauf`. */
export function useLeerlauf(aktiv: boolean, onAblauf: () => void): { fragen: boolean; weiter: () => void } {
  const [fragen, setFragen] = useState(false);
  const zuletzt = useRef(Date.now());
  const ablauf = useRef(onAblauf);
  useEffect(() => { ablauf.current = onAblauf; });

  useEffect(() => {
    if (!aktiv) return;
    zuletzt.current = Date.now();
    const lebenszeichen = () => {
      // Nach Ablauf zählt die Berührung nicht mehr: Sie kann schon vom nächsten Kunden stammen.
      if (Date.now() - zuletzt.current < LEERLAUF_FRAGE_MS) zuletzt.current = Date.now();
    };
    const arten = ["pointerdown", "keydown", "input", "scroll"] as const;
    arten.forEach((a) => window.addEventListener(a, lebenszeichen, { capture: true, passive: true }));
    const takt = setInterval(() => {
      const ruhe = Date.now() - zuletzt.current;
      if (ruhe >= LEERLAUF_LEEREN_MS) {
        zuletzt.current = Date.now();
        setFragen(false);
        ablauf.current();
      } else {
        setFragen(ruhe >= LEERLAUF_FRAGE_MS);
      }
    }, 1000);
    return () => {
      arten.forEach((a) => window.removeEventListener(a, lebenszeichen, { capture: true }));
      clearInterval(takt);
      setFragen(false);
    };
  }, [aktiv]);

  return {
    fragen,
    weiter: () => {
      zuletzt.current = Date.now();
      setFragen(false);
    },
  };
}
