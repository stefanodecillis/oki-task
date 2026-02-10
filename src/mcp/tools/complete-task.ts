import { z } from "zod";
import { loadState, saveState } from "../../tasks/index.js";
import { detectVcs, gitProvider, jjProvider } from "../../vcs/index.js";

export const completeTaskSchema = z.object({
  taskId: z.string().describe("ID of the task to mark as completed"),
  summary: z
    .string()
    .optional()
    .describe("Optional summary of what was accomplished"),
  stateDir: z
    .string()
    .optional()
    .default(".oki-task")
    .describe("Directory containing state files (defaults to .oki-task)"),
});

export type CompleteTaskInput = z.infer<typeof completeTaskSchema>;

export const completeTaskTool = {
  name: "complete_task",
  description:
    "Mark a task as completed. Discards the checkpoint (changes are kept) and returns the next pending task if any.",
  inputSchema: completeTaskSchema,
  handler: async (input: CompleteTaskInput) => {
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
                  error: `Cannot complete task "${input.taskId}" - current status is "${task.status}". Only in-progress tasks can be completed.`,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Discard checkpoint (we're keeping the changes since task succeeded)
      if (state.checkpoint) {
        const vcs = state.checkpoint.vcs === "git"
          ? gitProvider
          : state.checkpoint.vcs === "jj"
            ? jjProvider
            : await detectVcs();
        if (vcs) {
          await vcs.discardCheckpoint(state.checkpoint, process.cwd());
        }
        state.checkpoint = undefined;
      }

      // Update task status
      task.status = "completed";
      task.completedAt = new Date().toISOString();
      if (input.summary) {
        task.metadata = task.metadata || {};
        task.metadata.completionSummary = input.summary;
      }

      // Clear current task
      state.execution.currentTaskIndex = undefined;

      // Find next pending task
      const nextTask = state.tasks.find((t) => t.status === "pending");

      // Check if all tasks are done
      const allDone = !nextTask;
      if (allDone) {
        state.execution.completedAt = new Date().toISOString();
      }

      // Save state
      await saveState(stateDir, state);

      // Calculate progress
      const totalTasks = state.tasks.length;
      const completedTasks = state.tasks.filter(
        (t) => t.status === "completed"
      ).length;
      const failedTasks = state.tasks.filter(
        (t) => t.status === "failed"
      ).length;
      const skippedTasks = state.tasks.filter(
        (t) => t.status === "skipped"
      ).length;

      if (allDone) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: true,
                  message: "All tasks completed!",
                  summary: {
                    total: totalTasks,
                    completed: completedTasks,
                    failed: failedTasks,
                    skipped: skippedTasks,
                  },
                },
                null,
                2
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Task "${task.title}" completed.`,
                progress: `${completedTasks} of ${totalTasks} tasks completed`,
                nextTask: {
                  id: nextTask.id,
                  title: nextTask.title,
                  description: nextTask.description,
                },
                instruction: `Next: Use start_task with taskId "${nextTask.id}" to begin the next task.`,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[complete_task] Error: ${message}`);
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
