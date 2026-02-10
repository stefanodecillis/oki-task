import { z } from "zod";
import { loadState, saveState } from "../../tasks/index.js";
import { detectVcs, gitProvider, jjProvider } from "../../vcs/index.js";

export const failTaskSchema = z.object({
  taskId: z.string().describe("ID of the task that failed"),
  error: z.string().describe("Description of what went wrong"),
  retriable: z
    .boolean()
    .optional()
    .default(true)
    .describe("Whether this task can be retried (default: true)"),
  rollback: z
    .boolean()
    .optional()
    .default(true)
    .describe("Whether to rollback changes to pre-task state (default: true)"),
  stateDir: z
    .string()
    .optional()
    .default(".oki-task")
    .describe("Directory containing state files (defaults to .oki-task)"),
});

export type FailTaskInput = z.infer<typeof failTaskSchema>;

export const failTaskTool = {
  name: "fail_task",
  description:
    "Mark a task as failed. Rolls back changes to pre-task state (if in git repo), records the error, and suggests next action.",
  inputSchema: failTaskSchema,
  handler: async (input: FailTaskInput) => {
    try {
      const stateDir = input.stateDir || ".oki-task";
      const state = await loadState(stateDir);

      if (!state) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: false,
                  error: "No task state found.",
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Find the task
      const task = state.tasks.find((t) => t.id === input.taskId);
      if (!task) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: false,
                  error: `Task "${input.taskId}" not found`,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Validate state transition
      if (task.status !== "in-progress") {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: false,
                  error: `Cannot fail task "${input.taskId}" - current status is "${task.status}". Only in-progress tasks can be marked as failed.`,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Attempt rollback if requested and checkpoint exists
      let rollbackInfo: { attempted: boolean; success: boolean; message: string } = {
        attempted: false,
        success: false,
        message: "Rollback not attempted",
      };

      const shouldRollback = input.rollback ?? true;
      if (shouldRollback && state.checkpoint) {
        rollbackInfo.attempted = true;
        const vcs = state.checkpoint.vcs === "git"
          ? gitProvider
          : state.checkpoint.vcs === "jj"
            ? jjProvider
            : await detectVcs();

        if (vcs) {
          const result = await vcs.restoreCheckpoint(state.checkpoint, process.cwd());
          rollbackInfo.success = result.success;
          rollbackInfo.message = result.message;
        } else {
          rollbackInfo.message = "No VCS detected, cannot rollback";
        }

        // Clear checkpoint from state
        state.checkpoint = undefined;
      } else if (shouldRollback && !state.checkpoint) {
        rollbackInfo.message = "No checkpoint available for rollback";
      }

      // Update task status
      task.status = "failed";
      task.error = input.error;
      task.retriable = input.retriable ?? true;
      task.completedAt = new Date().toISOString();

      // Clear current task
      state.execution.currentTaskIndex = undefined;

      // Save state
      await saveState(stateDir, state);

      // Find next pending task
      const nextTask = state.tasks.find((t) => t.status === "pending");

      // Calculate progress
      const totalTasks = state.tasks.length;
      const completedTasks = state.tasks.filter(
        (t) => t.status === "completed"
      ).length;
      const failedTasks = state.tasks.filter(
        (t) => t.status === "failed"
      ).length;

      const response: Record<string, unknown> = {
        success: true,
        message: `Task "${task.title}" marked as failed.`,
        error: input.error,
        retriable: task.retriable,
        rollback: rollbackInfo,
        progress: `${completedTasks} completed, ${failedTasks} failed of ${totalTasks} tasks`,
      };

      if (task.retriable) {
        response.suggestion =
          "This task can be retried. Ask the user if they want to retry with a different approach.";
      } else {
        response.suggestion =
          "This task cannot be retried automatically. The user may need to fix something manually.";
      }

      if (nextTask) {
        response.nextTask = {
          id: nextTask.id,
          title: nextTask.title,
        };
        response.instruction = `You can continue with the next task using start_task with taskId "${nextTask.id}", or skip it using skip_task.`;
      } else {
        response.instruction =
          "No more pending tasks. Execution can be considered complete (with failures).";
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(response, null, 2),
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[fail_task] Error: ${message}`);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: false,
                error: message,
              },
              null,
              2
            ),
          },
        ],
        isError: true,
      };
    }
  },
};
