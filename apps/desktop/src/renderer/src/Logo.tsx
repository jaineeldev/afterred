import { useState } from "react";

// The AfterRed logo, drawn here rather than loaded as a picture so each part can move. The shapes are the
// ones in assets/logo-dark.svg.

const AFTER =
  "M1.9 0 27.5 -71H45.5L71.1 0H55.3L50.1 -15.1H22.8L17.6 0ZM27.1 -27.6H45.9L36.5 -55ZM77.3 0V-42.4H69.5V-53.6H77.3V-54.3Q77.3 -62.2 81.6 -66.6Q85.9 -71 94.9 -71H106.4V-59.8H98.2Q95.1 -59.8 93.7 -58.25Q92.3 -56.7 92.3 -53.6H105.6V-42.4H92.3V0ZM132.1 0Q123.8 0 119.9 -3.85Q116 -7.7 116 -16.1V-42.4H107.4V-53.6H116V-66.2H131V-53.6H145.1V-42.4H131V-17.9Q131 -14 132.65 -12.6Q134.3 -11.2 137.6 -11.2H145.1V0ZM173.6 1.2Q165.4 1.2 159.35 -2.3Q153.3 -5.8 149.95 -12.05Q146.6 -18.3 146.6 -26.8Q146.6 -35.2 149.9 -41.5Q153.2 -47.8 159.25 -51.3Q165.3 -54.8 173.5 -54.8Q181.5 -54.8 187.4 -51.3Q193.3 -47.8 196.55 -41.3Q199.8 -34.8 199.8 -25.8V-22.8H162.1Q162.4 -16.4 165.55 -13.3Q168.7 -10.2 173.9 -10.2Q181.7 -10.2 183.9 -16.7L199 -15.8Q196.8 -7.8 190.05 -3.3Q183.3 1.2 173.6 1.2ZM162.1 -32H184.4Q184.1 -37.9 181.15 -40.8Q178.2 -43.7 173.5 -43.7Q168.8 -43.7 165.75 -40.65Q162.7 -37.6 162.1 -32ZM205.5 0V-53.6H219.7L220.1 -42.9Q221.7 -48.5 224.8 -51.05Q227.9 -53.6 232.8 -53.6H237.7V-41.2H232.8Q226.5 -41.2 223.5 -38.65Q220.5 -36.1 220.5 -30.1V0Z";
const RED =
  "M245.3 0V-71H276.4Q284.2 -71 289.9 -68.4Q295.6 -65.8 298.75 -61.05Q301.9 -56.3 301.9 -49.8Q301.9 -43.3 298.45 -38.8Q295 -34.3 289.4 -32.6Q299.9 -31.1 300.8 -20.4L302.6 0H287.1L285.8 -18Q285.5 -22.1 283.25 -24.05Q281 -26 275.6 -26H260.5V0ZM260.5 -38.7H274.7Q280.2 -38.7 283.25 -41.25Q286.3 -43.8 286.3 -48.5Q286.3 -53.3 283.2 -55.75Q280.1 -58.2 274.2 -58.2H260.5ZM333 1.2Q324.8 1.2 318.75 -2.3Q312.7 -5.8 309.35 -12.05Q306 -18.3 306 -26.8Q306 -35.2 309.3 -41.5Q312.6 -47.8 318.65 -51.3Q324.7 -54.8 332.9 -54.8Q340.9 -54.8 346.8 -51.3Q352.7 -47.8 355.95 -41.3Q359.2 -34.8 359.2 -25.8V-22.8H321.5Q321.8 -16.4 324.95 -13.3Q328.1 -10.2 333.3 -10.2Q341.1 -10.2 343.3 -16.7L358.4 -15.8Q356.2 -7.8 349.45 -3.3Q342.7 1.2 333 1.2ZM321.5 -32H343.8Q343.5 -37.9 340.55 -40.8Q337.6 -43.7 332.9 -43.7Q328.2 -43.7 325.15 -40.65Q322.1 -37.6 321.5 -32ZM384 1.2Q377.2 1.2 372.25 -2.2Q367.3 -5.6 364.65 -11.9Q362 -18.2 362 -26.8Q362 -35.4 364.7 -41.65Q367.4 -47.9 372.35 -51.35Q377.3 -54.8 384 -54.8Q389.7 -54.8 393.85 -52.45Q398 -50.1 400.1 -46V-71H415.1V0H400.8L400.5 -7.9Q398.2 -3.6 393.85 -1.2Q389.5 1.2 384 1.2ZM388.9 -10.3Q394.3 -10.3 397.2 -14.5Q400.1 -18.7 400.1 -26.8Q400.1 -35 397.2 -39.15Q394.3 -43.3 388.9 -43.3Q383.6 -43.3 380.5 -38.9Q377.4 -34.5 377.4 -26.8Q377.4 -19.3 380.55 -14.8Q383.7 -10.3 388.9 -10.3Z";

const Run = ({ className, x }: { className: string; x: number }) => <circle className={className} cx={x} cy="16" r="3.2" strokeWidth="2.2" />;
const Link = ({ className, x }: { className: string; x: number }) => <path className={className} d={`M${x} 16h2.4`} strokeWidth="2" strokeLinecap="round" />;

/**
 * Arrives once, left to right: the trail, the red dot, then the name. While `waiting`, the trail keeps moving:
 * each run steps along and into the red dot, and a new one joins at the back. Every step ends on the plain
 * logo, so it starts without a jump, and finishes the step it's on before it stops.
 */
export function Logo({ waiting = false }: { waiting?: boolean }) {
  const [moving, setMoving] = useState(false);
  if (waiting && !moving) setMoving(true);

  return (
    <svg
      className={moving ? "logo moving" : "logo"}
      viewBox="0 0 697.9 151"
      width={232}
      role="img"
      aria-label="AfterRed"
      onAnimationIteration={() => {
        if (!waiting) setMoving(false);
      }}
    >
      <g transform="translate(11.85 -28.22) scale(6.4826)" fill="none" stroke="var(--text)">
        {moving && (
          <>
            <Run className="step joins" x={-3.2} />
            <Link className="step joins" x={0.2} />
          </>
        )}
        <g className="trail">
          <Run className="step" x={6} />
          <Link className="step" x={9.4} />
          <Run className="step last-run" x={15.2} />
          <Link className="step last-link" x={18.6} />
        </g>
        <g className="dot">
          <circle className="bump" cx="26" cy="16" r="4.6" fill="var(--red)" stroke="none" />
        </g>
      </g>
      <g className="name" transform="translate(246.22 111)">
        <path fill="var(--text)" d={AFTER} />
        <path fill="var(--red)" d={RED} />
      </g>
    </svg>
  );
}
