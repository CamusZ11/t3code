// oxlint-disable effecttsgo/node-builtin-import -- Effect's realPath keeps the requested letter case.
import * as NodeFSP from "node:fs/promises";

import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";

const personalAiInfraRoot = /(?:^|[\\/])\.t3[\\/]personal-ai-infra(?:[\\/]|$)/i;

export const isPersonalAiInfraPath = (value: string) => personalAiInfraRoot.test(value);

const isPrivateInfraFile = (value: string) => {
  const root = personalAiInfraRoot.exec(value);
  if (!root) return false;
  const [directory, ...parts] = value.slice(root.index + root[0].length).split(/[\\/]/);
  // Deployed Skills link to this tree. Keep their contents readable through project file previews.
  return (
    directory?.toLowerCase() !== "skills" ||
    !parts.length ||
    parts.some((part) => part.startsWith("."))
  );
};

/** Builds a check for the server's own state files, which client file reads do not serve. */
export const makeIsServerInternalPath = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  // Native realpath returns the on-disk letter case.
  const realPath = (value: string) =>
    Effect.promise(() => NodeFSP.realpath(value).catch(() => path.resolve(value)));
  return Effect.fn("ServerInternalPaths.isServerInternalPath")(function* (filePath: string) {
    const [file, stateDir, secretsDir] = yield* Effect.all(
      [realPath(filePath), realPath(config.stateDir), realPath(config.secretsDir)],
      { concurrency: "unbounded" },
    );
    return (
      isPrivateInfraFile(file) ||
      isWithinRoot(path, file, secretsDir) ||
      (path.dirname(file) === stateDir && path.basename(file).includes(".sqlite")) ||
      // macOS does not resolve `/dev/fd/N` to the open file's path.
      isWithinRoot(path, file, "/dev/fd")
    );
  });
});
