import { useEffect, useState } from "react";
import { Logo } from "./Logo.tsx";
import { Opening, useSlow } from "./Opening.tsx";
import { Welcome } from "./Welcome.tsx";

/** How long the logo takes to arrive. With animations turned off it's simply there, so there's no wait. */
const ARRIVAL = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1050;

export function App() {
  // Nothing takes time yet. Later this says what's being opened, like the saved history.
  const [task, setTask] = useState<string | null>(null);
  const slow = useSlow(task);

  // Welcome is an introduction, so the logo finishes arriving first. Later, anyone who has already set up
  // AfterRed goes straight to Home instead.
  const [arrived, setArrived] = useState(ARRIVAL === 0);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), ARRIVAL);
    return () => clearTimeout(timer);
  }, []);
  const open = arrived && task === null;

  // Only while building the app: press S to pretend it's a slow start, and again to stop.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) setTask((t) => (t ? null : "Opening your saved history…"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={open ? "app open" : "app"}>
      <header className="title-bar">
        {/* One logo the whole way through: it arrives in the middle, then moves up into the bar. */}
        <div className="brand">
          <Logo waiting={slow} />
        </div>
      </header>
      {open ? <Welcome /> : <Opening task={slow ? task : null} />}
    </div>
  );
}
