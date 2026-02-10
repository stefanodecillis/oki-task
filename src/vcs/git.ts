import { exec } from "child_process";
import { promisify } from "util";
import type { VcsCheckpoint, VcsProvider } from "./types.js";

const execAsync = promisify(exec);

const STASH_PREFIX = "oki-task-checkpoint";

async function git(
  command: string,
  cwd: string
): Promise<{ stdout: string; stderr: string } | null> {
  try {
    return await execAsync(`git ${command}`, { cwd });
  } catch {
    return null;
  }
}

async function discardChanges(cwd: string): Promise<boolean> {
  const checkoutResult = await git("checkout .", cwd);
  const cleanResult = await git("clean -fd", cwd);
  return checkoutResult !== null && cleanResult !== null;
}

export const gitProvider: VcsProvider = {
  name: "git",

  async isRepo(cwd: string): Promise<boolean> {
    const result = await git("rev-parse --is-inside-work-tree", cwd);
    return result?.stdout.trim() === "true";
  },

  async hasUncommittedChanges(cwd: string): Promise<boolean> {
    const result = await git("status --porcelain", cwd);
    if (!result) return false;
    return result.stdout.trim().length > 0;
  },

  async createCheckpoint(
    taskId: string,
    cwd: string
  ): Promise<VcsCheckpoint | null> {
    const hasChanges = await this.hasUncommittedChanges(cwd);
    const stashMessage = `${STASH_PREFIX}:${taskId}`;

    if (hasChanges) {
      const result = await git(`stash push -u -m "${stashMessage}"`, cwd);
      if (!result) {
        console.error("[git] Failed to create stash");
        return null;
      }

      const listResult = await git("stash list", cwd);
      let ref = "stash@{0}";
      if (listResult && listResult.stdout.includes(stashMessage)) {
        const lines = listResult.stdout.trim().split("\n");
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(stashMessage)) {
            ref = `stash@{${i}}`;
            break;
          }
        }
      } else {
        console.warn(
          `[git] Stash lookup failed or stash not found for "${stashMessage}" in ${cwd}; defaulting to ${ref} which may be inaccurate`
        );
      }

      return {
        vcs: "git",
        ref,
        taskId,
        hadChanges: true,
        createdAt: new Date().toISOString(),
      };
    }

    return {
      vcs: "git",
      ref: "none",
      taskId,
      hadChanges: false,
      createdAt: new Date().toISOString(),
    };
  },

  async restoreCheckpoint(
    checkpoint: VcsCheckpoint,
    cwd: string
  ): Promise<{ success: boolean; message: string }> {
    if (!checkpoint.hadChanges) {
      return {
        success: true,
        message: "No checkpoint found (no changes were stashed)",
      };
    }

    // Find the actual stash - search all stashes for our prefix
    const listResult = await git("stash list", cwd);
    if (!listResult) {
      return { success: false, message: "Failed to list stashes" };
    }

    // Find the stash matching this task's checkpoint
    const stashMessage = `${STASH_PREFIX}:${checkpoint.taskId}`;
    let actualRef: string | null = null;
    const lines = listResult.stdout.trim().split("\n");
    for (const line of lines) {
      if (line.includes(stashMessage)) {
        const match = line.match(/^(stash@\{\d+\})/);
        if (match) {
          actualRef = match[1];
        }
        break;
      }
    }

    if (!actualRef) {
      return {
        success: true,
        message: "No checkpoint found (no changes were stashed)",
      };
    }

    const discarded = await discardChanges(cwd);
    if (!discarded) {
      return {
        success: false,
        message: "Failed to discard current changes before restore",
      };
    }

    const result = await git(`stash pop ${actualRef}`, cwd);
    if (!result) {
      return {
        success: false,
        message:
          "Failed to restore checkpoint. You may need to run 'git stash pop' manually.",
      };
    }

    return { success: true, message: "Checkpoint restored successfully" };
  },

  async discardCheckpoint(
    checkpoint: VcsCheckpoint,
    cwd: string
  ): Promise<boolean> {
    if (!checkpoint.hadChanges) {
      return true;
    }

    // Find the actual stash ref
    const listResult = await git("stash list", cwd);
    if (!listResult) return true;

    const stashMessage = `${STASH_PREFIX}:${checkpoint.taskId}`;
    const lines = listResult.stdout.trim().split("\n");
    for (const line of lines) {
      if (line.includes(stashMessage)) {
        const match = line.match(/^(stash@\{\d+\})/);
        if (!match) continue;
        const result = await git(`stash drop ${match[1]}`, cwd);
        return result !== null;
      }
    }

    return true;
  },
};
