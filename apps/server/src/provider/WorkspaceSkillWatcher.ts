import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";

import { Effect, Scope } from "effect";

const DEFAULT_DEBOUNCE_MS = 250;
const DEFAULT_MAX_WATCHED_WORKSPACES = 32;

const PROJECT_SKILL_RELATIVE_DIRS = [
  ".agents/skills",
  ".agent/skills",
  ".claude/skills",
  ".gemini/skills",
  ".cursor/skills",
  ".opencode/skills",
  ".codex/skills",
] as const;

const USER_SKILL_RELATIVE_DIRS = [
  ".agents/skills",
  ".claude/skills",
  ".codex/skills",
  ".gemini/config/skills",
  ".gemini/antigravity/skills",
  ".gemini/antigravity-cli/skills",
  ".cursor/skills",
  ".opencode/skills",
] as const;

interface WatchedGroup {
  readonly watchers: Array<fs.FSWatcher>;
  timer: ReturnType<typeof setTimeout> | undefined;
}

function closeGroup(group: WatchedGroup): void {
  if (group.timer !== undefined) {
    clearTimeout(group.timer);
    group.timer = undefined;
  }
  for (const watcher of group.watchers) {
    try {
      watcher.close();
    } catch {
      // Best-effort cleanup on shutdown or eviction.
    }
  }
  group.watchers.length = 0;
}

function watchDirectories(
  directories: ReadonlyArray<string>,
  onTrigger: () => void,
  debounceMs: number,
): WatchedGroup {
  const group: WatchedGroup = { watchers: [], timer: undefined };

  const schedule = () => {
    if (group.timer !== undefined) {
      clearTimeout(group.timer);
    }
    group.timer = setTimeout(() => {
      group.timer = undefined;
      onTrigger();
    }, debounceMs);
  };

  for (const dir of directories) {
    if (!fs.existsSync(dir)) continue;
    try {
      const watcher = fs.watch(dir, { recursive: true }, () => {
        schedule();
      });
      watcher.on("error", () => {
        // Ignore watch errors (e.g. deleted directory or platform limits).
      });
      group.watchers.push(watcher);
    } catch {
      // Directory may have vanished or recursive watch may be unsupported.
    }
  }

  return group;
}

export interface WorkspaceSkillWatcher {
  readonly watchWorkspace: (cwd: string) => void;
}

export const makeWorkspaceSkillWatcher = (options: {
  readonly onWorkspaceChange: (cwd: string) => void;
  readonly onUserSkillsChange: () => void;
  readonly debounceMs?: number;
  readonly userHome?: string | null;
  readonly maxWatchedWorkspaces?: number;
}): Effect.Effect<WorkspaceSkillWatcher, never, Scope.Scope> =>
  Effect.gen(function* () {
    const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    const maxWatchedWorkspaces = options.maxWatchedWorkspaces ?? DEFAULT_MAX_WATCHED_WORKSPACES;
    const workspaceGroups = new Map<string, WatchedGroup>();
    let closed = false;

    const userHome = options.userHome === undefined ? os.homedir() : options.userHome;
    const userGroup =
      userHome !== null && userHome.length > 0
        ? watchDirectories(
            USER_SKILL_RELATIVE_DIRS.map((rel) => nodePath.join(userHome, rel)),
            () => {
              if (!closed) options.onUserSkillsChange();
            },
            debounceMs,
          )
        : undefined;

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        if (userGroup) closeGroup(userGroup);
        for (const group of workspaceGroups.values()) {
          closeGroup(group);
        }
        workspaceGroups.clear();
      }),
    );

    const watchWorkspace = (cwd: string): void => {
      if (closed || workspaceGroups.has(cwd)) return;

      while (workspaceGroups.size >= maxWatchedWorkspaces) {
        const oldestKey = workspaceGroups.keys().next().value;
        if (oldestKey === undefined) break;
        const oldestGroup = workspaceGroups.get(oldestKey);
        if (oldestGroup) closeGroup(oldestGroup);
        workspaceGroups.delete(oldestKey);
      }

      const dirs = PROJECT_SKILL_RELATIVE_DIRS.map((rel) => nodePath.join(cwd, rel));
      const group = watchDirectories(
        dirs,
        () => {
          if (!closed) options.onWorkspaceChange(cwd);
        },
        debounceMs,
      );
      workspaceGroups.set(cwd, group);
    };

    return { watchWorkspace };
  });
