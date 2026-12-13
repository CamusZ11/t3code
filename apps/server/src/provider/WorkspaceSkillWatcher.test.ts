import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Scope } from "effect";

import { makeWorkspaceSkillWatcher } from "./WorkspaceSkillWatcher.ts";

describe("WorkspaceSkillWatcher", () => {
  it.effect("triggers onWorkspaceChange when a project skill file is added or modified", () =>
    Effect.gen(function* () {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-skill-watcher-proj-"));
      const skillsDir = path.join(tmpDir, ".agents", "skills");
      fs.mkdirSync(skillsDir, { recursive: true });

      const triggered = yield* Deferred.make<string>();
      const scope = yield* Scope.make();

      try {
        const watcher = yield* makeWorkspaceSkillWatcher({
          onWorkspaceChange: (cwd) => {
            Deferred.doneUnsafe(triggered, Exit.succeed(cwd));
          },
          onUserSkillsChange: () => {},
          debounceMs: 30,
          userHome: null,
        }).pipe(Scope.provide(scope));

        watcher.watchWorkspace(tmpDir);

        const skillDir = path.join(skillsDir, "my-skill");
        fs.mkdirSync(skillDir, { recursive: true });
        fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: my-skill\n---\n");

        const changedCwd = yield* Deferred.await(triggered);
        assert.strictEqual(changedCwd, tmpDir);
      } finally {
        yield* Scope.close(scope, Exit.void);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }),
  );

  it.effect("triggers onUserSkillsChange when a user-level skill file changes", () =>
    Effect.gen(function* () {
      const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "t3-skill-watcher-home-"));
      const userSkillsDir = path.join(fakeHome, ".agents", "skills");
      fs.mkdirSync(userSkillsDir, { recursive: true });

      const triggered = yield* Deferred.make<void>();
      const scope = yield* Scope.make();

      try {
        yield* makeWorkspaceSkillWatcher({
          onWorkspaceChange: () => {},
          onUserSkillsChange: () => {
            Deferred.doneUnsafe(triggered, Exit.void);
          },
          debounceMs: 30,
          userHome: fakeHome,
        }).pipe(Scope.provide(scope));

        const skillDir = path.join(userSkillsDir, "user-skill");
        fs.mkdirSync(skillDir, { recursive: true });
        fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: user-skill\n---\n");

        yield* Deferred.await(triggered);
      } finally {
        yield* Scope.close(scope, Exit.void);
        fs.rmSync(fakeHome, { recursive: true, force: true });
      }
    }),
  );
});
