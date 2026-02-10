import { execFile } from "child_process";
import { promisify } from "util";
import type { VcsCheckpoint, VcsProvider } from "./types.js";

const execFileAsync = promisify(execFile);

async function jj(
  args: string[],
  cwd: string
): Promise<{ stdout: string; stderr: string } | null> {
  try {
    return await execFileAsync("jj", args, { cwd });
  } catch {
    return null;
  }
}

export const jjProvider: VcsProvider = {
  name: "jj",

  async isRepo(cwd: string): Promise<boolean> {
    const result = await jj(["root"], cwd);
    return result !== null;
  },

  async hasUncommittedChanges(cwd: string): Promise<boolean> {
    const result = await jj(["status"], cwd);
    if (!result) return false;
    return result.stdout.trim().length > 0;
  },

  async createCheckpoint(
    taskId: string,
    cwd: string
  ): Promise<VcsCheckpoint | null> {
    const result = await jj(
      ["op", "log", "--no-graph", "--limit", "1", "-T", "operation_id"],
      cwd
    );

    if (!result) {
      console.error("[jj] Failed to get current operation ID");
      return null;
    }

    const operationId = result.stdout.trim();
    if (!operationId) {
      console.error("[jj] Empty operation ID");
      return null;
    }

    return {
      vcs: "jj",
      ref: operationId,
      taskId,
      hadChanges: true,
      createdAt: new Date().toISOString(),
    };
  },

  async restoreCheckpoint(
    checkpoint: VcsCheckpoint,
    cwd: string
  ): Promise<{ success: boolean; message: string }> {
    const result = await jj(["op", "restore", checkpoint.ref], cwd);

    if (!result) {
      return {
        success: false,
        message: `Failed to restore jj operation ${checkpoint.ref}. You may need to run 'jj op restore ${checkpoint.ref}' manually.`,
      };
    }

    return { success: true, message: "Checkpoint restored via jj op restore" };
  },

  async discardCheckpoint(
    _checkpoint: VcsCheckpoint,
    _cwd: string
  ): Promise<boolean> {
    // No-op: jj operation log is append-only, jj handles its own GC
    return true;
  },
};
