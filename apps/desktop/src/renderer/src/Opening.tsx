import { useEffect, useState } from "react";

/** Most starts are quicker than this, and a message that flashes past only makes them feel slower. */
const SLOW_AFTER = 1000;

/** True once `task` has kept someone waiting long enough to be worth mentioning. */
export function useSlow(task: string | null): boolean {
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
  return slow;
}

/** The line under the logo while AfterRed opens: what it's really doing right now, in plain words. */
export function Opening({ task }: { task: string | null }) {
  return (
    <main>
      <p className="task" role="status">
        {task && <span>{task}</span>}
      </p>
    </main>
  );
}
