import { useEffect, useState } from "react";
import { Opening } from "./Opening.tsx";

export function App() {
  // Nothing takes time yet. Later this says what's being opened, like the saved history.
  const [task, setTask] = useState<string | null>(null);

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
    <>
      <div className="title-bar" />
      <Opening task={task} />
    </>
  );
}
