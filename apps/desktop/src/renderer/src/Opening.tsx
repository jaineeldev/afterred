import { useEffect, useState } from "react";
import { Logo } from "./Logo.tsx";

/** Most starts are quicker than this, and a message that flashes past only makes them feel slower. */
const SLOW_AFTER = 1000;

/**
 * What you see while AfterRed opens. `task` is what it's really doing right now, in plain words, or null
 * when there's nothing to wait for. It never holds the app back to finish the animation.
 */
export function Opening({ task }: { task: string | null }) {
  const busy = task !== null;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy]);

  return (
    <main className="opening">
      <h1>
        <Logo waiting={slow} />
      </h1>
      <p className="task" role="status">
        {slow && <span>{task}</span>}
      </p>
    </main>
  );
}
