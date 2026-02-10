# jj (Jujutsu) VCS Support for Checkpoints

## Motivation

jj's operation log is a better fit for checkpoints than git stashes. Operations are automatic, zero-cost, and restore atomically. This replaces manual stash management with idiomatic jj primitives.

## VCS Abstraction

A `VcsProvider` interface abstracts over git and jj. Detection is automatic: check for `.jj` directory first (jj priority since jj repos often also have `.git`), fall back to git, skip checkpoints if neither.

```typescript
// src/vcs/types.ts
interface VcsCheckpoint {
  vcs: "git" | "jj";
  ref: string;         // stash ref for git, operation ID for jj
  hadChanges: boolean;  // meaningful for git, always true for jj
  createdAt: string;
}

interface VcsProvider {
  name: "git" | "jj";
  isRepo(cwd: string): Promise<boolean>;
  hasUncommittedChanges(cwd: string): Promise<boolean>;
  createCheckpoint(taskId: string, cwd: string): Promise<VcsCheckpoint>;
  restoreCheckpoint(checkpoint: VcsCheckpoint, cwd: string): Promise<void>;
  discardCheckpoint(checkpoint: VcsCheckpoint, cwd: string): Promise<void>;
}
```

## jj Provider

- **Create checkpoint:** `jj op log --no-graph --limit 1 -T operation_id` to capture current operation ID. No explicit save needed (jj auto-snapshots).
- **Restore checkpoint:** `jj op restore <operation_id>` to atomically revert the entire repo state.
- **Discard checkpoint:** No-op. Operation log is append-only, jj handles its own GC.
- **Has uncommitted changes:** `jj status`, check if output is non-empty.
- **Is repo:** Check for `.jj` directory or `jj root` exit code.

## git Provider

Existing `src/git/index.ts` logic refactored to implement `VcsProvider`. Behavior unchanged.

## State & Compatibility

`Checkpoint` type replaced by `VcsCheckpoint` with explicit `vcs` field. Existing state files without a `vcs` field default to `"git"` at load time.

## File Changes

| Action | Path | Description |
|--------|------|-------------|
| New | `src/vcs/types.ts` | `VcsProvider` interface, `VcsCheckpoint` type |
| New | `src/vcs/detect.ts` | Auto-detection: `.jj` first, then `.git` |
| New | `src/vcs/jj.ts` | jj provider implementing `VcsProvider` |
| Refactor | `src/git/index.ts` → `src/vcs/git.ts` | Git provider implementing `VcsProvider` |
| New | `src/vcs/index.ts` | Re-exports and `detectVcs()` entry point |
| Update | `src/tasks/types.ts` | `Checkpoint` → `VcsCheckpoint` |
| Update | `src/mcp/tools/*` | Import from `src/vcs` instead of `src/git` |

## MCP Tool Interface

No changes. `start_task`, `fail_task`, `complete_task` behave identically regardless of VCS backend.
