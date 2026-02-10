export interface VcsCheckpoint {
  vcs: "git" | "jj";
  ref: string;
  taskId: string;
  hadChanges: boolean;
  createdAt: string;
}

export interface VcsProvider {
  name: "git" | "jj";
  isRepo(cwd: string): Promise<boolean>;
  hasUncommittedChanges(cwd: string): Promise<boolean>;
  createCheckpoint(taskId: string, cwd: string): Promise<VcsCheckpoint | null>;
  restoreCheckpoint(
    checkpoint: VcsCheckpoint,
    cwd: string
  ): Promise<{ success: boolean; message: string }>;
  discardCheckpoint(
    checkpoint: VcsCheckpoint,
    cwd: string
  ): Promise<boolean>;
}
