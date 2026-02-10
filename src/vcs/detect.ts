import { access } from "fs/promises";
import { join } from "path";
import type { VcsProvider } from "./types.js";
import { jjProvider } from "./jj.js";
import { gitProvider } from "./git.js";

/**
 * Detect the VCS provider for the given directory.
 * Checks for jj first (since jj repos often also have .git), then git.
 * Returns null if no VCS is detected.
 */
export async function detectVcs(
  cwd: string = process.cwd()
): Promise<VcsProvider | null> {
  // Check for jj first — jj repos contain .jj but may also have .git
  try {
    await access(join(cwd, ".jj"));
    if (await jjProvider.isRepo(cwd)) {
      return jjProvider;
    }
  } catch {
    // No .jj directory
  }

  // Fall back to git
  if (await gitProvider.isRepo(cwd)) {
    return gitProvider;
  }

  return null;
}
