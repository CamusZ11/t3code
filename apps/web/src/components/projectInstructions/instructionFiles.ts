import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";
import {
  getProjectFileQueryAtom,
  getUnsavedProjectFileQueryData,
} from "../files/projectFilesQueryState";

export type InstructionFile = {
  relativePath: "AGENTS.md" | "AGENT.md";
  original: string | null;
  contents: string;
};

export async function saveInstructions(
  environmentId: EnvironmentId,
  cwd: string,
  file: InstructionFile,
) {
  const { relativePath, original, contents } = file;
  const read = async (path: string) => {
    const result = await executeAtomQuery(
      appAtomRegistry,
      getProjectFileQueryAtom(environmentId, cwd, path),
      {
        refresh: true,
        reportFailure: false,
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (result._tag === "Failure") return undefined;
    return result.value;
  };
  const other = relativePath === "AGENT.md" ? "AGENTS.md" : original === null ? "AGENT.md" : null;
  if (other) {
    const alternate = await read(other);
    if (!alternate) return "failed";
    if (alternate.exists !== false || getUnsavedProjectFileQueryData(environmentId, cwd, other))
      return "conflict";
  }
  const before = await read(relativePath);
  if (
    !before ||
    before.readOnly ||
    before.truncated ||
    !readEnvironmentScope(environmentId, AuthFilesystemWriteScope)
  )
    return "failed";
  if (getUnsavedProjectFileQueryData(environmentId, cwd, relativePath)) return "conflict";
  const current = before.exists === false ? null : before.contents;
  if (current === contents) return "saved";
  if (current !== original) return "conflict";
  const result = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
    environmentId,
    input: { cwd, relativePath, contents },
  });
  if (result._tag === "Failure") return "failed";
  const after = await read(relativePath);
  return after && !after.truncated && after.exists !== false && after.contents === contents
    ? "saved"
    : "failed";
}
