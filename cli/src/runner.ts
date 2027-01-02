// The machine a job ran on. GitHub updates its runner images about once a week, which can break a build, or
// fix one, with no code change.

/** A runner image, as a job's log names it, like ubuntu-24.04 version 20261122.23.1. */
export type RunnerImage = { image: string; version: string };

/**
 * Reads the runner image from the note at the top of a job's log:
 *   ##[group]Runner Image
 *   Image: ubuntu-24.04
 *   Version: 20261122.23.1
 * Only that group counts. "Runner Image Provisioner" has a Version line too, for something else.
 */
export function runnerImage(log: string): RunnerImage | null {
  const lines = log.split("\n", 200).map((l) => l.replace(/^\S*\d{4}-\d\d-\d\dT[\d:.]+Z /, "").trim());
  const start = lines.findIndex((l) => /^##\[group\]Runner Image$/.test(l));
  if (start < 0) return null;
  let image: string | null = null;
  let version: string | null = null;
  for (const l of lines.slice(start + 1, start + 10)) {
    if (l.startsWith("##[endgroup]")) break;
    image ??= l.match(/^Image: (\S+)/)?.[1] ?? null;
    version ??= l.match(/^Version: (\S+)/)?.[1] ?? null;
  }
  return image && version ? { image, version } : null;
}

/** True only when both images are known and they're not the same one. */
export const differentImage = (a: RunnerImage | null | undefined, b: RunnerImage | null | undefined) =>
  !!a && !!b && (a.image !== b.image || a.version !== b.version);
