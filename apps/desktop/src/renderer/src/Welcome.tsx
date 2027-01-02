import { type CSSProperties, useEffect, useState } from "react";
import { GitHubIcon } from "./icons.tsx";

/** Oldest first. Older ones are fainter, and the latest is red. */
const AGES = ["oldest", "older", "recent", "latest"];

/** Everyday CI errors. */
const ERRORS = ["Error: ECONNRESET", "Timeout waiting for selector", "JavaScript heap out of memory", "npm error code ERESOLVE", "ENOSPC: no space left on device"];

/**
 * The error at one place in a history that never ends. It opens with the same one four times. After that each
 * error turns up, the one before it returns once, and then it comes back twice: so nearly every new failure
 * has been seen before, which is the point.
 */
function errorAt(place: number): string {
  const since = place - AGES.length;
  if (since < 0) return ERRORS[0]!;
  const turn = Math.floor(since / 4) + 1;
  return ERRORS[(since % 4 === 1 ? turn - 1 : turn) % ERRORS.length]!;
}

/** How long between one failure and the next. Writing the longest takes 1.2 seconds, so it's mostly still. */
const STEP = 2800;

/**
 * Counts the failures since the window opened. It holds still while someone is choosing a button or using
 * another window, and never starts with animations turned off.
 */
function useSteps() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const choosing = document.querySelector(".button:hover, .button:focus-visible") !== null;
      if (!still && !choosing && document.hasFocus()) setStep((n) => n + 1);
    }, STEP);
    return () => clearInterval(timer);
  }, []);
  return step;
}

/**
 * New errors keep being written under the last one, like lines in a log. Earlier ones light up when they match
 * the latest. Only a picture: it's the same for everyone, so it's hidden from screen readers and can't be
 * selected.
 */
function ErrorEcho() {
  const step = useSteps();
  const latest = step + AGES.length - 1;
  const row = (age: string, place: number) => {
    const error = errorAt(place);
    const match = error === errorAt(latest) ? " match" : "";
    const wasMatch = error === errorAt(latest - 1) ? " was-match" : "";
    return (
      <div key={place} className={`echo-row ${age}${match}${wasMatch}`}>
        <span className="echo-dot" />
        <span className="echo-text" style={{ "--letters": error.length } as CSSProperties}>
          <span>{error}</span>
          {/* It was red a moment ago. This copy fades out over the top. */}
          {step > 0 && age === "recent" && <span className="was-red">{error}</span>}
        </span>
      </div>
    );
  };
  return (
    <div className="echo" aria-hidden="true">
      {/* New rows each step, so every one starts from where the row after it was. */}
      <div key={step} className={step > 0 ? "echo-rows again" : "echo-rows"}>
        {step > 0 && row("gone", step - 1)}
        {AGES.map((age, n) => row(age, step + n))}
      </div>
    </div>
  );
}

/** The first thing a new user sees. It introduces AfterRed and offers two ways in. The demo does the explaining. */
export function Welcome() {
  return (
    <main className="welcome">
      <div className="welcome-words">
        <h1>
          <span>Your CI failed.</span> <span>Again?</span>
        </h1>
        <p className="lede">Recognise recurring failures in your GitHub Actions history.</p>
        {/* Neither button goes anywhere yet: the demo and sign-in are the next things to build. */}
        <div className="actions">
          <button className="button primary" type="button">
            Try the demo
          </button>
          <button className="button" type="button">
            <GitHubIcon size={18} />
            Sign in with GitHub
          </button>
        </div>
        <p className="privacy">Read-only. Logs stay on your computer.</p>
      </div>
      <ErrorEcho />
    </main>
  );
}
