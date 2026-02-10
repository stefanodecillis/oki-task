import { z } from "zod";
import { loadState, saveState } from "../../tasks/index.js";
import { detectVcs } from "../../vcs/index.js";

export const startTaskSchema = z.object({
  taskId: z.string().describe("ID of the task to start"),
  stateDir: z
    .string()
    .optional()
    .default(".oki-task")
    .describe("Directory containing state files (defaults to .oki-task)"),
});

export type StartTaskInput = z.infer<typeof startTaskSchema>;

export const startTaskTool = {
  name: "start_task",
  description:
    "Start executing a task. Creates a git checkpoint for rollback, marks the task as in-progress, and returns task details with progress indicator.",
  inputSchema: startTaskSchema,
  handler: async (input: StartTaskInput) => {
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
                  error:
                    "No task state found. Run list_tasks first to load a task file.",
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
      const taskIndex = state.tasks.findIndex((t) => t.id === input.taskId);
      if (taskIndex === -1) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: false,
                  error: `Task "${input.taskId}" not found`,
                  availableTasks: state.tasks.map((t) => t.id),
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      const task = state.tasks[taskIndex];

      // Validate state transition
      if (task.status !== "pending") {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: false,
                  error: `Cannot start task "${input.taskId}" - current status is "${task.status}". Only pending tasks can be started.`,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Check if another task is already in progress
      const inProgressTask = state.tasks.find(
        (t) => t.status === "in-progress"
      );
      if (inProgressTask) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  success: false,
                  error: `Cannot start task "${input.taskId}" - task "${inProgressTask.id}" is already in progress. Complete or fail it first.`,
                },
                null,
                2
              ),
            },
          ],
          isError: true,
        };
      }

      // Create VCS checkpoint for rollback capability
      let checkpointInfo: { created: boolean; message: string } = {
        created: false,
        message: "No VCS detected",
      };

      const vcs = await detectVcs();
      if (vcs) {
        const checkpoint = await vcs.createCheckpoint(input.taskId, process.cwd());
        if (checkpoint) {
          state.checkpoint = checkpoint;
          checkpointInfo = {
            created: true,
            message: vcs.name === "jj"
              ? `Checkpoint created via jj (op ${checkpoint.ref})`
              : checkpoint.hadChanges
                ? "Checkpoint created (changes stashed)"
                : "Checkpoint created (no uncommitted changes)",
          };
        } else {
          checkpointInfo = {
            created: false,
            message: "Failed to create checkpoint",
          };
        }
      }

      // Update task status
      task.status = "in-progress";
      task.startedAt = new Date().toISOString();

      // Update execution state
      state.execution.currentTaskIndex = taskIndex;
      if (!state.execution.startedAt) {
        state.execution.startedAt = new Date().toISOString();
      }

      // Save state
      await saveState(stateDir, state);

      // Calculate progress
      const totalTasks = state.tasks.length;
      const completedTasks = state.tasks.filter(
        (t) => t.status === "completed"
      ).length;
      const currentTaskNumber = completedTasks + 1;

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                progress: `Task ${currentTaskNumber} of ${totalTasks}`,
                task: {
                  id: task.id,
                  title: task.title,
                  description: task.description,
                  status: task.status,
                },
                checkpoint: checkpointInfo,
                message: `Started task "${task.title}". Execute this task now.`,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[start_task] Error: ${message}`);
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
