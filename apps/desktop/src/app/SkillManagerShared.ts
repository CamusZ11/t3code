// @effect-diagnostics nodeBuiltinImport:off - Inspect and change native skill symlinks.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function createSharedSkillLinks(
  home: string,
  checkDirectory: (path: string) => Promise<void>,
  refuse: (message: string) => Error,
) {
  const parent = NodePath.join(home, ".agents");
  const directory = NodePath.join(parent, "skills");
  const destination = (source: string) => NodePath.join(directory, NodePath.basename(source));

  async function exists(path: string) {
    try {
      await checkDirectory(path);
      return true;
    } catch (error) {
      if (missing(error)) return false;
      throw error;
    }
  }

  async function entries() {
    const sources = new Map<string, string | null>();
    if (!(await exists(directory))) return sources;
    const children = await NodeFSP.readdir(directory, { withFileTypes: true });
    await Promise.all(
      children.map(async (entry) => {
        const path = NodePath.join(directory, entry.name);
        const link = entry.isSymbolicLink() ? await NodeFSP.readlink(path).catch(() => null) : null;
        const skill =
          link === null
            ? null
            : await NodeFSP.stat(NodePath.join(path, "SKILL.md")).catch(() => null);
        sources.set(
          entry.name,
          link !== null && skill?.isFile() ? NodePath.resolve(directory, link) : null,
        );
      }),
    );
    return sources;
  }

  async function slot(source: string) {
    const path = destination(source);
    if (NodePath.dirname(path) !== directory || !NodePath.isAbsolute(source))
      throw refuse("Invalid shared skill path.");
    if (!(await exists(directory))) return "missing";
    try {
      const entry = await NodeFSP.lstat(path, { bigint: true });
      if (
        entry.isSymbolicLink() &&
        NodePath.resolve(directory, await NodeFSP.readlink(path)) === source
      ) {
        return `link:${entry.dev}:${entry.ino}:${entry.birthtimeNs}`;
      }
      return "occupied";
    } catch (error) {
      if (missing(error)) return "missing";
      throw error;
    }
  }

  async function apply(source: string, before: string) {
    if ((await slot(source)) !== before) throw refuse("The shared skill path changed.");
    if (before === "missing") {
      for (const path of [parent, directory]) {
        if (!(await exists(path))) await NodeFSP.mkdir(path);
      }
      await NodeFSP.symlink(source, destination(source), "dir");
    } else if (before.startsWith("link:")) {
      await NodeFSP.unlink(destination(source));
    } else {
      throw refuse("The shared skill path is already occupied.");
    }
  }
  return { directory, destination, entries, slot, apply };
}
