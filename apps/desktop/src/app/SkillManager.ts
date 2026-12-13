// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Desktop-only subprocess adapter with expiring operation previews.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import * as Schema from "effect/Schema";
import {
  SHARED_GLOBAL_SKILL_TARGET,
  SkillManagerSnapshot,
  SkillManagerErrorCode,
  type SkillManagerBridge,
  type SkillManagerResult,
  type SkillManagerTarget,
  type SkillManagerRequest,
} from "@t3tools/contracts";

import { createCopyFiles, diffFiles, type CopyFiles } from "./SkillManagerCopy.ts";
import { createSkillDeletion } from "./SkillManagerDelete.ts";
import { createGlobalDeployment, readSkillStatus } from "./SkillManagerGlobal.ts";
import { createSharedSkillLinks } from "./SkillManagerShared.ts";
import { createSkillCache, type SkillCacheOptions } from "./SkillManagerCache.ts";
import {
  gitEvidence,
  previewLibrarySync,
  validPull,
  type GitEvidence,
} from "./SkillManagerSync.ts";

class SkillTargetError extends Schema.TaggedError<
  SkillTargetError,
  { readonly brand: unique symbol }
>()("SkillTargetError", { message: Schema.String }) {}
class SkillReadError extends Schema.TaggedError<
  SkillReadError,
  { readonly brand: unique symbol }
>()("SkillReadError", { code: SkillManagerErrorCode }) {}
const isReadError = Schema.is(SkillReadError);
const isReadCode = Schema.is(SkillManagerErrorCode);
const readError = (code: SkillManagerErrorCode) => new SkillReadError({ code });
const readMessages: Record<SkillManagerErrorCode, string> = {
  ssh_connect: "Could not establish the Windows SSH connection.",
  ssh_disconnected: "The Windows SSH connection closed or timed out.",
  identity_mismatch: "The connected machine or environment does not match this target.",
  cli_unavailable: "The Infra CLI is unavailable or could not list the library.",
  inventory_invalid: "The Infra CLI returned an unreadable inventory.",
};
const isTargetError = Schema.is(SkillTargetError);
const targetError = (message: string) => new SkillTargetError({ message });
const text = Schema.String;
const nullable = Schema.NullOr(text);
const strings = Schema.Array(text);
const project = Schema.Struct({
  id: text,
  name: text,
  path: text,
  workspace_type: text,
  supports_skill_toggle: Schema.Boolean,
  path_exists: Schema.Boolean,
});
const projectsSchema = Schema.Array(project);
const skill = Schema.Struct({
  id: text,
  name: text,
  description: nullable,
  path: text,
  enabled: Schema.Boolean,
  tags: strings,
  preset_ids: strings,
  deployed_to: strings,
});
const skillsSchema = Schema.Array(skill);
const agentsSchema = Schema.Array(
  Schema.Struct({
    key: text,
    display_name: text,
    installed: Schema.Boolean,
    enabled: Schema.Boolean,
    skills_dir: text,
  }),
);
const presetsSchema = Schema.Array(
  Schema.Struct({ id: text, name: text, skill_count: Schema.Number }),
);
const showSchema = Schema.Struct({
  project,
  agents: Schema.Array(
    Schema.Struct({
      key: text,
      display_name: text,
      shared_by: strings,
      skills_dir: text,
      installed: Schema.Boolean,
      enabled: Schema.Boolean,
    }),
  ),
  skills: Schema.Array(
    Schema.Struct({
      name: text,
      description: nullable,
      path: text,
      relative_path: text,
      agent: text,
      enabled: Schema.Boolean,
      sync_status: text,
      center_skill_id: nullable,
    }),
  ),
});
const reportSchema = Schema.Struct({
  ok: Schema.Boolean,
  action: text,
  dry_run: Schema.Boolean,
  project_id: text,
  project_path: text,
  agents: strings,
  skills: strings,
  targets: Schema.Array(
    Schema.Struct({
      skill: text,
      agent: text,
      shared_by: strings,
      path: text,
      result: text,
      sync_status: Schema.optionalKey(text),
    }),
  ),
});
const detailSchema = Schema.Struct({ id: text, markdown: text });
const identitySchema = Schema.Struct({ machine: text, environmentIds: strings });
const inventorySchema = Schema.Struct({
  machine: text,
  environmentIds: strings,
  library: skillsSchema,
  projects: projectsSchema,
  agents: agentsSchema,
  presets: presetsSchema,
});
const windowsCli =
  "$cli=Join-Path $env:LOCALAPPDATA 'Programs\\Personal AI Infra\\skills-manager-cli.exe';" +
  "if(!(Test-Path -LiteralPath $cli -PathType Leaf)){$cli=Join-Path $env:USERPROFILE '.skills-manager\\bin\\skills-manager-cli.exe'};" +
  "if(!(Test-Path -LiteralPath $cli -PathType Leaf)){Fail-Read cli_unavailable};";
const windowsInventory =
  windowsCli +
  String.raw`
function Read-List($name,$fields){
 try{$out=& $cli --json $name list;if($LASTEXITCODE -ne 0){Fail-Read cli_unavailable}}
 catch{Fail-Read cli_unavailable}
 try{
  $raw=($out -join [Environment]::NewLine).Trim()
  if(!$raw.StartsWith('[')){Fail-Read inventory_invalid}
  $items=ConvertFrom-Json -InputObject $raw
  foreach($record in $items){$record | Select-Object -Property $fields}
 }catch{Fail-Read inventory_invalid}
}
$payload=[ordered]@{
 machine=$env:COMPUTERNAME
 environmentIds=@($envId)
 library=@(Read-List skills @('id','name','description','path','enabled','tags','preset_ids','deployed_to'))
 projects=@(Read-List projects @('id','name','path','workspace_type','supports_skill_toggle','path_exists'))
 agents=@(Read-List agents @('key','display_name','installed','enabled','skills_dir'))
 presets=@(Read-List presets @('id','name','skill_count'))
}
$json=ConvertTo-Json -InputObject $payload -Depth 8 -Compress
$bytes=[Text.Encoding]::UTF8.GetBytes($json)
$buffer=[IO.MemoryStream]::new()
$gzip=[IO.Compression.GZipStream]::new($buffer,[IO.Compression.CompressionMode]::Compress,$true)
$gzip.Write($bytes,0,$bytes.Length)
$gzip.Dispose()
[Console]::Write([Convert]::ToBase64String($buffer.ToArray()))
`;
const unpackInventory = (data: unknown) => {
  try {
    if (typeof data !== "string") throw readError("inventory_invalid");
    const decoded = NodeZlib.gunzipSync(Buffer.from(data.trim(), "base64"), {
      maxOutputLength: 8 * 1024 * 1024,
    });
    return JSON.parse(decoded.toString("utf8")) as unknown;
  } catch {
    throw readError("inventory_invalid");
  }
};
const decode =
  <A>(schema: Schema.ConstraintDecoder<A>) =>
  (value: unknown) =>
    Schema.decodeUnknownSync(schema)(value);
const normalize = (value: string, windows: boolean) => {
  if (!windows) return value.replace(/\/+$/, "");
  const path = value
    .replaceAll("\\", "/")
    .replace(/^\/\/\?\//, "")
    .replace(/\/+$/, "");
  return path.toLowerCase();
};
const samePath = (a: string, b: string, windows: boolean) =>
  normalize(a, windows) === normalize(b, windows);
const clean = (value: string) => value.length > 0 && value.length < 4096 && !/[\0\r\n]/.test(value);
const psString = (value: string) =>
  "([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
  Buffer.from(value).toString("base64") +
  "')))";
const windowsPath = (value: string) => {
  const path = value.replaceAll("/", "\\").replace(/^\\\\\?\\/, "");
  if (
    !/^[a-z]:\\/i.test(path) ||
    !clean(path) ||
    path
      .slice(3)
      .split("\\")
      .some((part) => part && !safePart(part))
  )
    throw targetError("Invalid Windows skill path");
  return NodePath.win32.normalize(path);
};
const windowsSlotScript = (root: string | null, library?: string) =>
  "$project=" +
  (root === null ? "$env:USERPROFILE" : psString(windowsPath(root))) +
  ";$lib=" +
  (library ? psString(windowsPath(library)) : "$null") +
  ";" +
  String.raw`
function Tree($dir){
 foreach($f in Get-ChildItem -LiteralPath $dir -Force){
  if($f.Attributes -band 1024){return $false}
  if($f.PSIsContainer -and !(Tree $f.FullName)){return $false}
 }
 return $true
}
function Slot($p){
 if(![IO.Directory]::Exists($project)){return 'unsafe'}
 $item=$null
 for($q=$p;$q;$q=[IO.Path]::GetDirectoryName($q)){
  $n=Get-Item -LiteralPath $q -Force -ErrorAction SilentlyContinue
  if($n){
   if(!$n.PSIsContainer){return 'unsafe'}
   if($q -eq $p){$item=$n}elseif($n.Attributes -band 1024){return 'unsafe'}
  }else{
   $parent=[IO.Path]::GetDirectoryName($q)
   if([IO.Directory]::Exists($parent) -and (Get-ChildItem -LiteralPath $parent -Force | Where-Object Name -eq ([IO.Path]::GetFileName($q)))){return 'unsafe'}
  }
 }
 if(!$item){return 'missing'}
 if($item.Attributes -band 1024){
  if(!$lib -or $item.LinkType -notin @('Junction','SymbolicLink') -or @($item.Target).Count -ne 1){return 'unsafe'}
  $dest=([string](@($item.Target)[0])).Replace('/','\')
  if($dest.StartsWith('\\?\') -or $dest.StartsWith('\??\')){$dest=$dest.Substring(4)}
  if($dest.TrimEnd('\') -ine $lib.TrimEnd('\')){return 'unsafe'}
  for($q=$lib;$q;$q=[IO.Path]::GetDirectoryName($q)){
   $n=Get-Item -Force -LiteralPath $q
   if(!$n.PSIsContainer -or ($n.Attributes -band 1024)){return 'unsafe'}
  }
  if(!(Tree $lib)){return 'unsafe'}
  return 'link'
 }
 if(!(Tree $p)){return 'unsafe'}
 $md=Get-Item -LiteralPath (Join-Path $p 'SKILL.md') -Force -ErrorAction SilentlyContinue
 if(!$md -or $md.PSIsContainer){return 'unsafe'}
 return ('copy:'+$item.CreationTimeUtc.Ticks+':'+$md.CreationTimeUtc.Ticks)
}
`;
type Preview = Extract<SkillManagerRequest, { kind: "preview" }>;
type Move = (
  target: SkillManagerTarget,
  from: string,
  to: string,
  library?: string,
  expected?: string,
) => Promise<void>;
const safePart = (value: string) =>
  clean(value) && !/[\\/:*?"<>|]/.test(value) && !/[. ]$/.test(value);
const validateDirectory = (root: string, dir: string, windows: boolean) => {
  const path = windows ? NodePath.win32 : NodePath.posix;
  const segments = path.relative(root, dir).split(path.sep);
  if (
    !path.isAbsolute(root) ||
    !path.isAbsolute(dir) ||
    !segments.every(safePart) ||
    segments.length < 2 ||
    segments.at(-1) !== "skills" ||
    !samePath(path.join(root, ...segments), dir, windows)
  )
    throw targetError("Invalid project skills directory");
};
const checkLocalPath = async (path: string, absent = false) => {
  const entries = path.split("/").filter(Boolean);
  let current = "/";
  for (const entry of entries) {
    current = NodePath.join(current, entry);
    const stat = await NodeFSP.lstat(current).catch((error: unknown) => {
      if (absent && error instanceof Error && "code" in error && error.code === "ENOENT")
        return null;
      throw error;
    });
    if (!stat) return;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw targetError("Unsafe project path");
  }
  if (absent) throw targetError("Destination already exists");
};
const checkLocalTree = async (root: string): Promise<void> => {
  for (const entry of await NodeFSP.readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory()) await checkLocalTree(NodePath.join(root, entry.name));
    else if (!entry.isFile()) throw targetError("Unsupported file in project skill");
  }
};
export interface SkillManagerRunner {
  sharedSkillLinks?: ReturnType<typeof createSharedSkillLinks>;
  libraryEntry?: (target: SkillManagerTarget, path: string) => Promise<string>;
  inventory?: (target: SkillManagerTarget) => Promise<unknown>;
  gitEvidence: (target: SkillManagerTarget, dir: string) => Promise<GitEvidence>;
  physical: (
    target: SkillManagerTarget,
    path: string,
    library?: string,
    globalDir?: string,
  ) => Promise<string>;
  receipt: (
    key: string,
    mode: "check" | "record" | "forget",
    baseline?: string,
  ) => Promise<boolean>;
  baseline?: (key: string) => Promise<string | null>;
  copyFiles?: CopyFiles;
  move: Move;
  identity: (
    target: SkillManagerTarget,
  ) => Promise<{ machine: string; environmentIds: readonly string[] }>;
  digest: (target: SkillManagerTarget, paths: readonly string[]) => Promise<string>;
  runMany?: (
    target: SkillManagerTarget,
    commands: readonly (readonly string[])[],
  ) => Promise<readonly unknown[]>;
  run: (target: SkillManagerTarget, args: readonly string[]) => Promise<unknown>;
}

export function createSkillManagerRunner(
  stateDir: string,
  receiptDir = NodePath.join(stateDir, "skill-deployments"),
  runWindows?: (target: SkillManagerTarget, script: string) => Promise<unknown>,
): SkillManagerRunner {
  const controlPath = NodePath.join(
    NodeOS.tmpdir(),
    "t3-" + NodeCrypto.randomBytes(8).toString("hex"),
  );
  const options = [
    "-C",
    "-o",
    "StrictHostKeyChecking=no",
    "-n",
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=75",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-S",
    controlPath,
  ];
  const exec = NodeUtil.promisify(NodeChildProcess.execFile);
  let connecting: Promise<void> | undefined;
  const connect = async () => {
    if (
      await NodeFSP.lstat(controlPath).then(
        (stat) => stat.isSocket(),
        () => false,
      )
    )
      return;
    // A detached OpenSSH master must not inherit the command's output pipes.
    await new Promise<void>((resolve, reject) => {
      const child = NodeChildProcess.spawn(
        "/usr/bin/ssh",
        [...options, "-M", "-N", "-f", "-o", "ControlPersist=90", "camuszhang"],
        { stdio: "ignore", timeout: 100000 },
      );
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              signal
                ? "Windows SSH connection timed out."
                : "Unable to open the Windows SSH connection.",
            ),
          );
      });
    });
  };
  const windows = async (target: SkillManagerTarget, script: string, timeout = 100000) => {
    const command =
      "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding;$ErrorActionPreference='Stop';" +
      "function Fail-Read($code){[Console]::Write('T3_FAILURE:'+$code);exit 0};" +
      "$identityFile=Join-Path $env:USERPROFILE '.t3\\userdata\\environment-id';" +
      "try{$envId=([IO.File]::ReadAllText($identityFile)).Trim()}catch{Fail-Read identity_mismatch};" +
      "if($env:COMPUTERNAME -ne " +
      psString(target.machine) +
      " -or $envId -cne " +
      psString(target.environmentId) +
      "){Fail-Read identity_mismatch};" +
      script;
    const interpret = (raw: unknown) => {
      if (typeof raw !== "string") return raw;
      const value = raw.replace(/^\uFEFF/, "").trim();
      if (value.startsWith("T3_FAILURE:")) {
        const code = value.slice("T3_FAILURE:".length);
        if (isReadCode(code)) throw readError(code);
      }
      if (script === windowsInventory || runWindows) return value;
      try {
        return JSON.parse(value) as unknown;
      } catch {
        throw readError("inventory_invalid");
      }
    };
    if (runWindows)
      return interpret(
        await runWindows(target, command).catch(() => {
          throw readError("ssh_disconnected");
        }),
      );
    const encode = (value: string) => Buffer.from(value, "utf16le").toString("base64");
    let encoded = encode(command);
    if (encoded.length > 7600) {
      const compressed = NodeZlib.gzipSync(Buffer.from(command, "utf8")).toString("base64");
      encoded = encode(
        "$stream=[IO.MemoryStream]::new([Convert]::FromBase64String('" +
          compressed +
          "'));" +
          "$reader=[IO.StreamReader]::new([IO.Compression.GZipStream]::new($stream,[IO.Compression.CompressionMode]::Decompress),[Text.Encoding]::UTF8);" +
          "& ([scriptblock]::Create($reader.ReadToEnd()))",
      );
    }
    if (encoded.length > 7600) throw targetError("Windows command exceeds the supported length.");
    connecting ??= connect().finally(() => {
      connecting = undefined;
    });
    await connecting.catch(() => {
      throw readError("ssh_connect");
    });
    const result = await exec(
      "/usr/bin/ssh",
      [
        ...options,
        "-o",
        "ControlMaster=no",
        "camuszhang",
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        encoded,
      ],
      { timeout, maxBuffer: 8 * 1024 * 1024 },
    ).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === 255)
        throw readError("ssh_disconnected");
      if (error instanceof Error && "killed" in error && error.killed)
        throw readError("ssh_disconnected");
      throw readError("inventory_invalid");
    });
    return interpret(result.stdout);
  };
  const physical: SkillManagerRunner["physical"] = async (target, path, library, globalDir) => {
    const root = globalDir ? NodeOS.homedir() : target.projectPath;
    const win = target.platform === "windows";
    const api = win ? NodePath.win32 : NodePath.posix;
    const parent = api.dirname(path);
    const folder = api.basename(parent);
    if (!root || !safePart(api.basename(path))) throw targetError("Invalid skill path");
    if (globalDir) {
      if (
        target.projectPath ||
        target.projectId ||
        !samePath(parent, globalDir, win) ||
        !api.isAbsolute(parent)
      )
        throw targetError("Invalid global skill path");
      if (!win) {
        const parts = api.relative(root, parent).split(api.sep);
        if (
          parts.length < 2 ||
          !parts.every(safePart) ||
          (!parts[0]?.startsWith(".") && parts[0] !== "Library") ||
          parts[0] === ".skills-manager"
        )
          throw targetError("Global skill directory is outside the Agent home.");
      }
    } else {
      if (!["skills", "skills-disabled"].includes(folder))
        throw targetError("Invalid project skill path");
      validateDirectory(root, api.join(api.dirname(parent), "skills"), win);
    }
    if (!samePath(path, api.join(api.dirname(parent), folder, api.basename(path)), win))
      throw targetError("Invalid project skill path");
    if (win) {
      const result = await windows(
        target,
        windowsSlotScript(globalDir ? null : root, library) +
          (globalDir
            ? "$dir=" +
              psString(windowsPath(globalDir)) +
              ";$base=$env:USERPROFILE.TrimEnd('\\')+'\\';if(!$dir.StartsWith($base,[StringComparison]::OrdinalIgnoreCase) -or $dir.Substring($base.Length) -notmatch '^(?!\\.skills-manager\\\\)(?:\\.[^\\\\]+|AppData)\\\\'){throw 'Invalid global directory'};"
            : "") +
          "ConvertTo-Json -InputObject (Slot " +
          psString(windowsPath(path)) +
          ") -Compress",
      );
      if (library === undefined && result === "missing") return "";
      if (
        library &&
        typeof result === "string" &&
        (result === "link" || /^copy:\d+:\d+$/.test(result))
      )
        return result;
      throw targetError("The project path is missing, occupied or contains an unverified link.");
    }
    await checkLocalPath(root);
    if (library === undefined) {
      await checkLocalPath(path, true);
      return "";
    }
    await checkLocalPath(parent);
    const entry = await NodeFSP.lstat(path, { bigint: true });
    if (entry.isSymbolicLink()) {
      if (!NodePath.isAbsolute(library) || (await NodeFSP.readlink(path)) !== library)
        throw targetError("Only a direct link to this library skill can be moved.");
      await checkLocalPath(library);
      return "link";
    }
    if (!entry.isDirectory()) throw targetError("Expected a project skill directory.");
    await checkLocalTree(path);
    return `copy:${entry.dev}:${entry.ino}:${entry.birthtimeNs}`;
  };
  const transfer = async (
    target: SkillManagerTarget,
    from: string,
    to: string,
    library?: string,
    expected?: string,
  ) => {
    const win = target.platform === "windows";
    const path = win ? NodePath.win32 : NodePath.posix;
    const root = target.projectPath;
    const parent = path.dirname(from);
    const name = path.basename(from);
    const enabled = path.basename(parent) === "skills";
    const sibling = enabled ? "skills-disabled" : "skills";
    if (
      !root ||
      !safePart(name) ||
      (!enabled && path.basename(parent) !== "skills-disabled") ||
      !samePath(path.join(path.dirname(parent), sibling, name), to, win)
    )
      throw new Error("Invalid skill move");
    validateDirectory(root, enabled ? parent : path.dirname(to), win);
    if (win) {
      if (!library || !expected) throw targetError("The Windows skill was not verified");
      const result = await windows(
        target,
        windowsSlotScript(root, library) +
          "$src=" +
          psString(windowsPath(from)) +
          ";$dst=" +
          psString(windowsPath(to)) +
          ";$proof=" +
          psString(expected) +
          ";" +
          "function Guard {if((Slot $src) -ne $proof -or (Slot $dst) -ne 'missing'){throw 'Changed skill'}};" +
          "Guard;$null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dst));Guard;" +
          "[IO.Directory]::Move($src,$dst);[Console]::Write('true')",
      );
      if (result !== true) throw new Error("Unverified Windows skill move");
      return;
    }
    await physical(target, from, library ?? "");
    await physical(target, to);
    await NodeFSP.mkdir(path.dirname(to), { recursive: true });
    const source = await physical(target, from, library ?? "");
    if (expected && source !== expected) throw targetError("Changed skill");
    await physical(target, to);
    await NodeFSP.rename(from, to);
  };
  const receiptFile = (key: string) => {
    if (!/^[0-9a-f]{64}$/.test(key)) throw targetError("Invalid deployment receipt");
    return NodePath.join(
      receiptDir,
      NodeCrypto.createHash("sha256").update(stateDir).update(key).digest("hex"),
    );
  };
  const readReceipt = async (key: string) =>
    NodeFSP.readFile(receiptFile(key), "utf8").catch(() => null);
  return {
    sharedSkillLinks: createSharedSkillLinks(NodeOS.homedir(), checkLocalPath, targetError),
    libraryEntry: async (target, path) => {
      if (target.platform === "windows") {
        const result = await windows(
          target,
          windowsSlotScript(NodePath.win32.dirname(path)) +
            "ConvertTo-Json -InputObject (Slot " +
            psString(windowsPath(path)) +
            ") -Compress",
        );
        if (typeof result === "string" && (result === "missing" || /^copy:\d+:\d+$/.test(result)))
          return result;
        throw targetError("Unsafe library directory.");
      }
      await checkLocalPath(NodePath.dirname(path));
      const entry = await NodeFSP.lstat(path, { bigint: true }).catch((error: unknown) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      if (!entry) return "missing";
      if (!entry.isDirectory() || !(await NodeFSP.lstat(NodePath.join(path, "SKILL.md"))).isFile())
        throw targetError("Unsafe library directory.");
      await checkLocalTree(path);
      return `copy:${entry.dev}:${entry.ino}:${entry.birthtimeNs}`;
    },
    inventory: async (target) => unpackInventory(await windows(target, windowsInventory, 180000)),
    gitEvidence: async (target, dir) => {
      if (
        !clean(dir) ||
        !(target.platform === "windows" ? NodePath.win32 : NodePath.posix).isAbsolute(dir)
      )
        throw targetError("Invalid library directory");
      if (target.platform === "windows") {
        return decode(gitEvidence)(
          await windows(
            target,
            "$repo=" +
              psString(dir.replace(/^\\\\\?\\/, "")) +
              ";" +
              "function Read-Git { $rows=& git.exe --no-optional-locks -C $repo @args;if($LASTEXITCODE -ne 0){throw 'Cannot inspect Git history'};return $rows };" +
              "$head=Read-Git rev-parse HEAD;$upstream=Read-Git rev-parse '@{u}';" +
              "$dirty=@(Read-Git status --porcelain).Count -gt 0;" +
              "$trailers=@(Read-Git log --topo-order --reverse '--grep=Skills-Manager-' '--format=%B' HEAD | Where-Object {$_ -match '^\\s*Skills-Manager-(Conflicts|Resolved):'});" +
              "[pscustomobject]@{head=$head;upstream=$upstream;dirty=$dirty;trailers=$trailers}|ConvertTo-Json -Compress",
          ),
        );
      }
      const git = async (...args: string[]) =>
        (
          await exec("/usr/bin/git", ["--no-optional-locks", "-C", dir, ...args], {
            timeout: 25000,
            maxBuffer: 8 * 1024 * 1024,
          })
        ).stdout.trim();
      const [head, upstream, porcelain, history] = await Promise.all([
        git("rev-parse", "HEAD"),
        git("rev-parse", "@{u}"),
        git("status", "--porcelain"),
        git("log", "--topo-order", "--reverse", "--grep=Skills-Manager-", "--format=%B", "HEAD"),
      ]);
      return {
        head,
        upstream,
        dirty: porcelain.length > 0,
        trailers: history
          .split(/\r?\n/)
          .filter((line) => /^\s*Skills-Manager-(Conflicts|Resolved):/.test(line)),
      };
    },
    physical,
    copyFiles: createCopyFiles(physical, checkLocalPath, windows, windowsPath, psString),
    baseline: async (key) =>
      (await readReceipt(key))?.match(/^verified:([a-f0-9]{64})$/)?.[1] ?? null,
    receipt: async (key, mode, baseline) => {
      const file = receiptFile(key);
      if (mode === "record") {
        await NodeFSP.mkdir(receiptDir, { recursive: true, mode: 0o700 });
        await NodeFSP.writeFile(file, baseline ? "verified:" + baseline : "verified", {
          mode: 0o600,
          flag: "wx",
        });
        return true;
      }
      if (mode === "forget") {
        await NodeFSP.rm(file, { force: true });
        return false;
      }
      return /^verified(?::[a-f0-9]{64})?$/.test((await readReceipt(key)) ?? "");
    },
    move: transfer,
    identity: async (target) => {
      if (target.platform === "darwin") {
        const environmentId = (
          await NodeFSP.readFile(NodePath.join(stateDir, "environment-id"), "utf8")
        ).trim();
        return { machine: NodeOS.hostname(), environmentIds: [environmentId] };
      }
      return decode(identitySchema)(
        await windows(
          target,
          "[pscustomobject]@{machine=$env:COMPUTERNAME;environmentIds=@($envId)}|ConvertTo-Json -Compress",
        ),
      );
    },
    digest: async (target, paths) => {
      const compare = (digests: readonly string[]) => {
        const first = digests[0];
        if (!first || paths.length !== digests.length || digests.some((value) => value !== first))
          throw targetError("The project copy differs from the library");
        return first;
      };
      if (target.platform === "windows") {
        const result = await windows(
          target,
          "$hashes=@();foreach($root in @(" +
            paths.map((path) => psString(windowsPath(path))).join(",") +
            ")){$root=(Get-Item -LiteralPath $root -Force).FullName;$rows=@();" +
            "foreach($f in Get-ChildItem -LiteralPath $root -Recurse -File -Force|Sort-Object FullName){" +
            "$rows+=($f.FullName.Substring($root.Length)+' '+(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash)};" +
            "if(!$rows.Count){throw 'Skill missing'};$hashes+=($rows -join [char]10)};" +
            "ConvertTo-Json -InputObject $hashes -Compress",
        );
        return compare(
          decode(strings)(result).map((value) =>
            NodeCrypto.createHash("sha256").update(value).digest("hex"),
          ),
        );
      }
      const digest = async (root: string) => {
        const hash = NodeCrypto.createHash("sha256");
        const visit = async (path: string, seen: Set<string>) => {
          const real = await NodeFSP.realpath(path);
          const stat = await NodeFSP.stat(path);
          if (stat.isDirectory()) {
            if (seen.has(real)) throw new Error("Skill directory cycle");
            const nested = new Set(seen).add(real);
            for (const name of (await NodeFSP.readdir(path)).sort())
              await visit(NodePath.join(path, name), nested);
          } else if (stat.isFile()) {
            hash.update(JSON.stringify([NodePath.relative(root, path), stat.size]));
            hash.update(await NodeFSP.readFile(path));
          } else throw new Error("Unsupported skill file");
        };
        await visit(root, new Set());
        return hash.digest("hex");
      };
      return compare(await Promise.all(paths.map(digest)));
    },
    runMany: async (target, commands) => {
      if (target.platform !== "windows") {
        const rows: unknown[] = [];
        for (const args of commands) {
          const result = await exec(
            NodePath.join(NodeOS.homedir(), ".skills-manager/bin/skills-manager-cli"),
            ["--json", ...args],
            { timeout: 25000, maxBuffer: 8 * 1024 * 1024 },
          );
          rows.push(JSON.parse(result.stdout.trim()));
        }
        return rows;
      }
      const script =
        "$cli=Join-Path $env:LOCALAPPDATA 'Programs\\Personal AI Infra\\skills-manager-cli.exe';" +
        "if(!(Test-Path -LiteralPath $cli)){$cli=Join-Path $env:USERPROFILE '.skills-manager\\bin\\skills-manager-cli.exe'};$rows=@();" +
        commands
          .map(
            (args) =>
              "$arguments=@(" +
              ["--json", ...args].map(psString).join(",") +
              ");$out=& $cli @arguments;if($LASTEXITCODE -ne 0){throw 'Infra command failed'};" +
              "$rows+=($out -join [Environment]::NewLine);",
          )
          .join("") +
        "[Console]::Write('['+($rows -join ',')+']')";
      const result = await windows(target, script, 180000);
      if (!Array.isArray(result)) throw new Error("Invalid Infra response");
      return result;
    },
    run: async (target, args) => {
      if (target.platform === "windows") {
        const argumentsList = ["--json", ...args].map(psString).join(",");
        const result = await windows(
          target,
          "$cli=Join-Path $env:LOCALAPPDATA 'Programs\\Personal AI Infra\\skills-manager-cli.exe';" +
            "if(!(Test-Path -LiteralPath $cli)){$cli=Join-Path $env:USERPROFILE '.skills-manager\\bin\\skills-manager-cli.exe'};" +
            "$arguments=@(" +
            argumentsList +
            ");$out=& $cli @arguments;" +
            "if($LASTEXITCODE -ne 0){[Console]::Write('null')}else{[Console]::Write(($out -join [Environment]::NewLine))}",
        );
        if (result === null && args.includes("--dry-run"))
          throw targetError(
            "Infra rejected this deployment preview. Check for an existing or changed copy.",
          );
        return result;
      }
      const result = await exec(
        NodePath.join(NodeOS.homedir(), ".skills-manager/bin/skills-manager-cli"),
        ["--json", ...args],
        { timeout: 25000, maxBuffer: 8 * 1024 * 1024 },
      ).catch((error: unknown) => {
        if (
          args.includes("--dry-run") &&
          error instanceof Error &&
          "code" in error &&
          error.code === 1
        )
          throw targetError(
            "Infra rejected this deployment preview. Check for an existing or changed copy.",
          );
        throw error;
      });
      return JSON.parse(result.stdout.trim()) as unknown;
    },
  };
}

export function createSkillManager(
  runner: SkillManagerRunner,
  now = Date.now,
  cacheOptions?: SkillCacheOptions,
): SkillManagerBridge {
  const cache = createSkillCache(cacheOptions, now);
  const tickets = new Map<
    string,
    {
      target: SkillManagerTarget;
      fingerprint: string;
      expiresAt: number;
      action: Preview["action"];
      skillId: string;
      agent: string;
    }
  >();
  const syncTickets = new Map<
    string,
    { target: SkillManagerTarget; fingerprint: string; expiresAt: number }
  >();
  const windowsConfirmationMs = 180000;
  const windowsRecheckMs = 600000;
  let writingEnvironment: string | undefined;
  const validateTarget = (target: SkillManagerTarget) => {
    if (
      !clean(target.environmentId) ||
      !clean(target.machine) ||
      (target.projectPath !== undefined && !clean(target.projectPath)) ||
      (target.projectId !== undefined && !clean(target.projectId))
    )
      throw readError("identity_mismatch");
  };
  const checkIdentity = (target: SkillManagerTarget, identity: typeof identitySchema.Type) => {
    if (
      !identity.environmentIds.includes(target.environmentId) ||
      identity.machine.toLowerCase() !== target.machine.toLowerCase()
    )
      throw readError("identity_mismatch");
    return identity;
  };
  const identify = async (target: SkillManagerTarget) => {
    validateTarget(target);
    return checkIdentity(target, await runner.identity(target));
  };
  const inventory = async (target: SkillManagerTarget) => {
    validateTarget(target);
    if (target.platform === "windows" && runner.inventory) {
      const raw = await runner.inventory(target);
      try {
        return decode(inventorySchema)(raw);
      } catch {
        throw readError("inventory_invalid");
      }
    }
    const identity = await identify(target);
    const commands = [
      ["skills", "list"],
      ["projects", "list"],
      ["agents", "list"],
      ["presets", "list"],
    ];
    const rows: unknown[] = [];
    if (runner.runMany) rows.push(...(await runner.runMany(target, commands)));
    else for (const args of commands) rows.push(await runner.run(target, args));
    const [library, projects, agents, presets] = rows;
    try {
      return decode(inventorySchema)({ ...identity, library, projects, agents, presets });
    } catch {
      throw readError("inventory_invalid");
    }
  };
  const inspect = async (target: SkillManagerTarget) => {
    const identity = await inventory(target);
    checkIdentity(target, identity);
    const { library, projects, agents, presets } = identity;
    const matches =
      target.projectPath === undefined
        ? []
        : projects.filter((row) =>
            samePath(row.path, target.projectPath!, target.platform === "windows"),
          );

    if (matches.length > 1) throw targetError("Ambiguous project path");
    const match = matches[0];
    const show = match
      ? decode(showSchema)(await runner.run(target, ["projects", "show", match.id]))
      : null;
    if (
      show &&
      (show.project.id !== match?.id ||
        !samePath(show.project.path, match.path, target.platform === "windows"))
    )
      throw readError("identity_mismatch");
    const mapProject = (row: (typeof projects)[number]) => ({
      id: row.id,
      name: row.name,
      path: row.path,
      exists: row.path_exists,
    });
    const writable = show?.project.workspace_type === "project" && show.project.path_exists;
    const shared =
      target.platform === "darwin" && !target.projectPath && !target.projectId
        ? runner.sharedSkillLinks
        : undefined;
    const entries = await shared?.entries().catch(() => null);
    return decode(SkillManagerSnapshot)({
      target,
      machine: identity.machine,
      ...(shared && entries ? { sharedSkillsDir: shared.directory } : {}),
      library: library.map((row) => {
        const entry = entries?.get(NodePath.basename(row.path));
        return {
          ...row,
          presetIds: row.preset_ids,
          deployedTo: row.deployed_to,
          ...(entry === row.path
            ? { globallyShared: true }
            : entry !== undefined
              ? { globalShareOccupied: true }
              : {}),
        };
      }),
      agents: show
        ? show.agents.map((row) => ({
            ...row,
            name: row.display_name,
            skillsDir: row.skills_dir,
            sharedBy: row.shared_by,
          }))
        : agents.map((row) => ({
            ...row,
            name: row.display_name,
            skillsDir: row.skills_dir,
            sharedBy: agents
              .filter((other) =>
                samePath(other.skills_dir, row.skills_dir, target.platform === "windows"),
              )
              .map((other) => other.key)
              .sort(),
          })),
      projects: projects.map(mapProject),
      presets: presets.map((row) => ({ id: row.id, name: row.name, skillCount: row.skill_count })),
      project: show ? mapProject(show.project) : null,
      projectSkills:
        show?.skills.map((row) => ({
          ...row,
          relativePath: row.relative_path,
          syncStatus: row.sync_status,
          matchedSkillId: row.center_skill_id,
        })) ?? [],
      capabilities: {
        deploy:
          target.projectPath === undefined
            ? projects.some((row) => row.path_exists && row.workspace_type === "project")
            : writable,
        undeploy: writable,
        toggle: writable && show.project.supports_skill_toggle,
        global: target.projectPath === undefined && target.projectId === undefined,
      },
    });
  };
  const deletion = createSkillDeletion(runner, inspect, normalize, targetError);
  const deleteTickets = new Map<
    string,
    {
      input: Extract<SkillManagerRequest, { kind: "deletePreview" }>;
      fingerprint: string;
      expiresAt: number;
    }
  >();
  const globalDeployment = createGlobalDeployment(runner, inspect, normalize, targetError);
  type GlobalPreview = Extract<SkillManagerRequest, { kind: "globalPreview" }>;
  const planGlobal = async (input: GlobalPreview) => {
    if (input.agent !== SHARED_GLOBAL_SKILL_TARGET) {
      const plan = await globalDeployment.plan(input);
      return { ...plan, shared: false as const, sharedBy: plan.tool.sharedBy, plan };
    }
    const { target, skillId, action } = input;
    const links = runner.sharedSkillLinks;
    if (!links || target.platform !== "darwin" || target.projectId || target.projectPath)
      throw targetError("Global sharing is available on the local Mac.");
    if (!clean(skillId) || skillId.startsWith("-")) throw targetError("Invalid skill selection.");
    const snapshot = await inspect(target);
    const skill = snapshot.library.find((row) => row.id === skillId);
    if (!skill || !snapshot.sharedSkillsDir || !safePart(NodePath.basename(skill.path)))
      throw targetError("The selected skill or shared directory is unavailable.");
    const destination = links.destination(skill.path);
    const status = readSkillStatus(await runner.run(target, ["skills", "status", skillId]));
    const source = await runner.libraryEntry?.(target, skill.path);
    if (status.id !== skillId || status.path !== skill.path || !source?.startsWith("copy:"))
      throw targetError("The central skill changed. Refresh the library.");
    if (
      status.agents.some(
        (agent) => agent.target_path && samePath(agent.target_path, destination, false),
      )
    )
      throw targetError("This link is managed by an Agent. Use its deployment icon to change it.");
    const proof = await links.slot(skill.path);
    if (action === "deploy" ? proof !== "missing" : !proof.startsWith("link:"))
      throw targetError("The shared skill path is already occupied or has changed.");
    const fingerprint = JSON.stringify([skill.path, destination, source, proof]);
    return { skill, destination, shared: true as const, sharedBy: [], fingerprint, proof, links };
  };
  const globalTickets = new Map<
    string,
    {
      input: Extract<SkillManagerRequest, { kind: "globalPreview" }>;
      fingerprint: string;
      expiresAt: number;
    }
  >();
  type CopyPreview = Extract<SkillManagerRequest, { kind: "copyPreview" }>;
  const copyTickets = new Map<
    string,
    { input: CopyPreview; fingerprint: string; expiresAt: number }
  >();
  const selectProject = async (input: Omit<Preview, "kind"> | CopyPreview) => {
    const snapshot = await inspect(input.target);
    const project = snapshot.project;
    if (!project?.exists || !snapshot.capabilities.deploy)
      throw targetError("Choose an existing registered project");
    const skill = snapshot.library.find((row) => row.id === input.skillId);
    const agent = snapshot.agents.find((row) => row.key === input.agent);
    if (
      !skill ||
      !agent ||
      !clean(input.skillId) ||
      !clean(input.agent) ||
      input.skillId.startsWith("-") ||
      input.agent.startsWith("-") ||
      !clean(project.id) ||
      project.id.startsWith("-")
    )
      throw new Error("Unknown skill or Agent");
    const win = input.target.platform === "windows";
    const path = win ? NodePath.win32 : NodePath.posix;
    validateDirectory(project.path, agent.skillsDir, win);
    const exclusive = (keys: readonly string[]) => keys.length === 1 && keys[0] === agent.key;
    if (
      !exclusive(agent.sharedBy) ||
      snapshot.agents.some(
        (other) => other.key !== agent.key && samePath(other.skillsDir, agent.skillsDir, win),
      )
    )
      throw targetError("Shared Agent directory requires separate review");
    const copies = snapshot.projectSkills.filter(
      (row) => row.agent === input.agent && row.matchedSkillId === input.skillId,
    );
    const copy = copies[0];
    const slot = (enabled: boolean, name: string) =>
      path.join(path.dirname(agent.skillsDir), enabled ? "skills" : "skills-disabled", name);
    const receiptFor = (source: string) => (identity: string) =>
      NodeCrypto.createHash("sha256")
        .update(
          JSON.stringify([
            input.target.environmentId,
            project.id,
            project.path,
            agent.key,
            agent.skillsDir,
            skill.id,
            skill.path,
            path.basename(source),
            identity,
          ]),
        )
        .digest("hex");

    return {
      snapshot,
      project,
      skill,
      agent,
      win,
      path,
      exclusive,
      copies,
      copy,
      slot,
      receiptFor,
    };
  };
  const plan = async (input: Omit<Preview, "kind">) => {
    const {
      snapshot,
      project,
      skill,
      agent,
      win,
      path,
      exclusive,
      copies,
      copy,
      slot,
      receiptFor,
    } = await selectProject(input);
    if (input.action === "deploy") {
      if (!agent.installed || !agent.enabled || copies.length !== 0)
        throw targetError("Agent unavailable or skill already deployed");
    } else if (
      copies.length !== 1 ||
      !copy ||
      copy.syncStatus !== "in_sync" ||
      !safePart(copy.relativePath) ||
      !samePath(copy.path, slot(copy.enabled, copy.relativePath), win)
    ) {
      throw targetError("Modified or unmatched project skills are preserved");
    }
    const finish = async (paths: string[], args: string[], report?: typeof reportSchema.Type) => {
      const source = paths[0]!;
      const proof = await runner.physical(input.target, source, copy ? skill.path : undefined);
      if (paths[1]) await runner.physical(input.target, paths[1]);
      const receiptKey = receiptFor(source);
      if (copy && proof !== "link" && !(await runner.receipt(receiptKey(proof), "check")))
        throw targetError(
          "No verified deployment record for this project copy. Its files have been preserved.",
        );
      const content = await runner.digest(input.target, [
        skill.path,
        ...(proof === "link" ? [] : copies.map((row) => row.path)),
      ]);
      const fingerprint = NodeCrypto.createHash("sha256")
        .update(JSON.stringify({ project, paths, report, skill, copies, agent, content, proof }))
        .digest("hex");
      return { project, skill, paths, args, fingerprint, report, content, proof, receiptKey };
    };
    if (input.action === "enable" || input.action === "disable") {
      const enable = input.action === "enable";
      if (!snapshot.capabilities.toggle || !copy || copy.enabled === enable)
        throw targetError("Skill toggle is not available");
      const destination = slot(enable, copy.relativePath);
      return finish([copy.path, destination], []);
    }
    const args = ["projects", input.action, project.id, skill.id, "--agent", agent.key];
    const report = decode(reportSchema)(await runner.run(input.target, [...args, "--dry-run"]));
    const row = report.targets[0];
    if (
      !report.ok ||
      !report.dry_run ||
      report.action !== input.action ||
      report.project_id !== project.id ||
      !samePath(report.project_path, project.path, win) ||
      report.agents.length !== 1 ||
      report.agents[0] !== input.agent ||
      report.skills.length !== 1 ||
      report.skills[0] !== skill.name ||
      report.targets.length !== 1 ||
      !row ||
      row.agent !== input.agent ||
      !exclusive(row.shared_by) ||
      row.skill !== skill.name ||
      !safePart(path.basename(row.path)) ||
      !samePath(row.path, copy?.path ?? slot(true, path.basename(row.path)), win) ||
      row.result !== (input.action === "deploy" ? "would_create" : "would_remove")
    )
      throw targetError("Unexpected deployment preview");
    return finish([row.path], args, report);
  };
  const copyPlan = async (input: CopyPreview) => {
    const { snapshot, project, skill, agent, win, path, copies, copy, slot, receiptFor } =
      await selectProject(input);
    const norm = (value: string) =>
      normalize(path.normalize(value), win).normalize("NFC").toLowerCase();
    const overlaps = (a: string, b: string) =>
      a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
    if (
      !copy ||
      copies.length !== 1 ||
      !safePart(copy.relativePath) ||
      !samePath(copy.path, slot(copy.enabled, copy.relativePath), win) ||
      !path.isAbsolute(skill.path) ||
      !samePath(path.normalize(skill.path), skill.path, win) ||
      snapshot.projectSkills.filter((row) => norm(row.path) === norm(copy.path)).length !== 1 ||
      snapshot.agents.filter(
        (row) => row.key === agent.key || norm(row.skillsDir) === norm(agent.skillsDir),
      ).length !== 1 ||
      snapshot.library.filter((row) => row.id === skill.id || norm(row.path) === norm(skill.path))
        .length !== 1 ||
      snapshot.library.some((row) => overlaps(norm(row.path), norm(copy.path))) ||
      snapshot.projects.some(
        (row) => row.id !== project.id && overlaps(norm(row.path), norm(copy.path)),
      )
    )
      throw targetError(
        "Choose one registered project copy outside the library and other Agent directories.",
      );
    const proof = await runner.physical(input.target, copy.path, skill.path);
    const receiptKey = receiptFor(copy.path);
    const key = receiptKey(proof);
    const linked = proof === "link";
    const files = linked ? null : await runner.copyFiles?.(input.target, skill.path, copy.path);
    if (files === undefined) throw targetError("Copy comparison is unavailable.");
    const diff = files ? diffFiles(files) : { added: [], modified: [], removed: [] };
    const baseline = linked ? null : await runner.baseline?.(key);
    const blocked: Extract<SkillManagerResult, { status: "copyPreview" }>["blocked"] = !files
      ? "link"
      : !(await runner.receipt(key, "check"))
        ? "unverified"
        : !baseline
          ? "baseline"
          : baseline !== files.destination.digest
            ? "modified"
            : !diff.added.length && !diff.removed.length && !diff.modified.length
              ? "current"
              : null;
    const fingerprint = NodeCrypto.createHash("sha256")
      .update(
        JSON.stringify({
          project,
          skill,
          agent,
          copy,
          proof,
          baseline,
          source: files?.source.digest,
          destination: files?.destination.digest,
        }),
      )
      .digest("hex");
    return {
      snapshot,
      project,
      skill,
      agent,
      copy,
      proof,
      files,
      diff,
      blocked,
      fingerprint,
      key,
    };
  };
  return async (input) => {
    const exclusive = "ticket" in input;
    const selected = exclusive
      ? input.kind === "execute"
        ? (tickets.get(input.ticket)?.target ?? globalTickets.get(input.ticket)?.input.target)
        : input.kind === "deleteExecute"
          ? deleteTickets.get(input.ticket)?.input.target
          : input.kind === "copyExecute"
            ? copyTickets.get(input.ticket)?.input.target
            : syncTickets.get(input.ticket)?.target
      : input.target;
    const locked =
      writingEnvironment !== undefined && writingEnvironment === selected?.environmentId;
    if (input.kind === "cached") return locked ? { status: "miss" } : cache.cached(input.target);
    if (locked || (exclusive && writingEnvironment !== undefined))
      return { status: "stale", message: "Another skill operation is still running." };
    if (exclusive) writingEnvironment = selected?.environmentId;
    let writing = false;
    try {
      if (input.kind === "deletePreview") {
        const { skill, agents, fingerprint } = await deletion.plan(input);
        const expiresAt =
          now() + (input.target.platform === "windows" ? windowsConfirmationMs : 60000);
        for (const [id, entry] of deleteTickets)
          if (entry.expiresAt <= now()) deleteTickets.delete(id);
        const ticket = fingerprint ? NodeCrypto.randomUUID() : null;
        if (ticket && fingerprint) deleteTickets.set(ticket, { input, fingerprint, expiresAt });
        return {
          status: "deletePreview",
          ticket,
          expiresAt,
          skillId: skill.id,
          skill: skill.name,
          path: skill.path,
          agents,
        };
      }
      if (input.kind === "deleteExecute") {
        const pending = deleteTickets.get(input.ticket);
        deleteTickets.delete(input.ticket);
        const stale = {
          status: "stale" as const,
          message: "The skill changed or the preview expired. Refresh the library.",
        };
        if (!pending || now() >= pending.expiresAt) return stale;
        const { target } = pending.input;
        cache.cancel(target);
        const deadline =
          target.platform === "windows" ? now() + windowsRecheckMs : pending.expiresAt;
        const current = await deletion.plan(pending.input);
        if (current.fingerprint !== pending.fingerprint || now() >= deadline) return stale;
        await cache.invalidate(target);
        if (!(await deletion.stillUndeployed(target, current.skill)) || now() >= deadline)
          return stale;
        writing = true;
        const snapshot = await deletion.apply(pending.input, current.skill.path);
        await cache.remember(snapshot, now());
        return { status: "applied", snapshot };
      }
      if (input.kind === "copyPreview") {
        const planned = await copyPlan(input);
        const expiresAt =
          now() + (input.target.platform === "windows" ? windowsConfirmationMs : 60000);
        for (const [id, entry] of copyTickets) if (entry.expiresAt <= now()) copyTickets.delete(id);
        const ticket = planned.blocked ? null : NodeCrypto.randomUUID();
        if (ticket) copyTickets.set(ticket, { input, fingerprint: planned.fingerprint, expiresAt });
        return {
          status: "copyPreview",
          skill: planned.skill.name,
          agent: input.agent,
          path: planned.copy.path,
          ...planned.diff,
          blocked: planned.blocked,
          ticket,
          expiresAt,
        };
      }
      if (input.kind === "copyExecute") {
        const pending = copyTickets.get(input.ticket);
        copyTickets.delete(input.ticket);
        const stale = {
          status: "stale" as const,
          message: "The project copy changed or the preview expired. Compare it again.",
        };
        if (!pending || now() >= pending.expiresAt || !runner.copyFiles) return stale;
        const request = pending.input;
        const target = request.target;
        cache.cancel(target);
        const deadline =
          target.platform === "windows" ? now() + windowsRecheckMs : pending.expiresAt;
        const current = await copyPlan(request);
        if (
          !current.files ||
          current.blocked ||
          current.fingerprint !== pending.fingerprint ||
          now() >= deadline
        )
          return stale;
        await cache.invalidate(target, true);
        if (now() >= deadline) return stale;
        writing = true;
        const source = current.files.source.digest;
        const result = await runner.copyFiles(target, current.skill.path, current.copy.path, {
          source,
          destination: current.files.destination.digest,
          proof: current.proof,
        });
        if (result.source.digest !== source || result.destination.digest !== source)
          throw new Error("Unexpected copy content");
        const after = await copyPlan(request);
        if (
          after.project.id !== current.project.id ||
          after.skill.path !== current.skill.path ||
          after.copy.path !== current.copy.path ||
          after.copy.enabled !== current.copy.enabled ||
          after.copy.syncStatus !== "in_sync" ||
          after.files?.source.digest !== source ||
          after.files.destination.digest !== source ||
          after.key === current.key ||
          after.blocked !== "unverified"
        )
          throw new Error("Copy readback failed");
        await runner.receipt(after.key, "record", source);
        if ((await runner.baseline?.(after.key)) !== source)
          throw new Error("Copy receipt could not be verified");
        await result.releaseBackup?.();
        await runner.receipt(current.key, "forget");
        await cache.remember(after.snapshot, now());
        return { status: "applied", snapshot: after.snapshot };
      }
      if (input.kind === "syncPreview") {
        if (input.target.platform !== "windows")
          throw targetError("Only the Windows library can be synchronized here.");
        await identify(input.target);
        const { sync, fingerprint } = await previewLibrarySync(runner, input.target);
        const expiresAt = now() + windowsConfirmationMs;
        for (const [id, entry] of syncTickets) if (entry.expiresAt <= now()) syncTickets.delete(id);
        const ticket = sync.blocked === null ? NodeCrypto.randomUUID() : null;
        if (ticket) syncTickets.set(ticket, { target: input.target, fingerprint, expiresAt });
        return { status: "syncPreview", sync, ticket, expiresAt };
      }
      if (input.kind === "syncExecute") {
        const pending = syncTickets.get(input.ticket);
        syncTickets.delete(input.ticket);
        if (!pending || now() >= pending.expiresAt)
          return { status: "stale", message: "Check the Windows library again." };
        cache.cancel(pending.target);
        const recheckBy = now() + windowsRecheckMs;
        await identify(pending.target);
        const current = await previewLibrarySync(runner, pending.target);
        if (
          current.sync.blocked ||
          current.fingerprint !== pending.fingerprint ||
          now() >= recheckBy
        )
          return {
            status: "stale",
            message: "The library changed. Check again before synchronizing.",
          };
        await cache.invalidate(pending.target);
        writing = true;
        const pulled = await runner.run(pending.target, ["git", "pull"]).catch(() => null);
        await identify(pending.target);
        const { sync, source } = await previewLibrarySync(runner, pending.target);
        if (
          !validPull(pulled) ||
          source !== current.source ||
          sync.blocked === "source" ||
          sync.blocked === "upstream" ||
          sync.blocked === "changes" ||
          sync.blocked === "conflict" ||
          sync.blocked === "diverged"
        )
          throw new Error("The library could not be verified after pulling.");
        return { status: "syncApplied", sync };
      }
      if (input.kind === "inspect")
        return await cache.inspect(input.target, input.force === true, () => inspect(input.target));
      if (input.kind === "detail") {
        const snapshot = await inspect(input.target);
        if (!snapshot.library.some((row) => row.id === input.skillId))
          throw new Error("Unknown skill");
        const detail = decode(detailSchema)(
          await runner.run(input.target, ["skills", "show", input.skillId]),
        );
        if (detail.id !== input.skillId) throw new Error("Skill identity changed");
        return { status: "detail", skillId: input.skillId, markdown: detail.markdown };
      }
      if (input.kind === "globalPreview") {
        const planned = await planGlobal(input);
        const ticket = NodeCrypto.randomUUID();
        const expiresAt =
          now() + (input.target.platform === "windows" ? windowsConfirmationMs : 60000);
        for (const [id, entry] of globalTickets)
          if (entry.expiresAt <= now()) globalTickets.delete(id);
        globalTickets.set(ticket, { input, fingerprint: planned.fingerprint, expiresAt });
        return {
          status: "globalPreview",
          ticket,
          expiresAt,
          skill: planned.skill.name,
          agent: input.agent,
          action: input.action,
          paths: [planned.destination],
          sharedBy: planned.sharedBy,
        };
      }
      if (input.kind === "preview") {
        const planned = await plan(input);
        const ticket = NodeCrypto.randomUUID();
        const expiresAt =
          now() + (input.target.platform === "windows" ? windowsConfirmationMs : 60000);
        for (const [id, entry] of tickets) if (entry.expiresAt < now()) tickets.delete(id);
        tickets.set(ticket, {
          ...input,
          fingerprint: planned.fingerprint,
          expiresAt,
        });
        return {
          status: "preview",
          ticket,
          action: input.action,
          skill: planned.skill.name,
          agent: input.agent,
          project: planned.project,
          paths: planned.paths,
          expiresAt,
        };
      }
      const global = globalTickets.get(input.ticket);
      if (global) {
        globalTickets.delete(input.ticket);
        if (now() >= global.expiresAt)
          return {
            status: "stale",
            message: "The global preview expired. Preview the change again.",
          };
        const request = global.input;
        cache.cancel(request.target);
        const deadline =
          request.target.platform === "windows" ? now() + windowsRecheckMs : global.expiresAt;
        const planned = await planGlobal(request);
        const proof = planned.shared
          ? await planned.links.slot(planned.skill.path)
          : await runner.physical(
              request.target,
              planned.destination,
              request.action === "undeploy" ? planned.skill.path : undefined,
              planned.tool.skillsDir,
            );
        if (
          proof !== planned.proof ||
          global.fingerprint !== planned.fingerprint ||
          now() >= deadline
        )
          return { status: "stale", message: "The global deployment changed. Preview it again." };
        await cache.invalidate(request.target);
        writing = true;
        let snapshot;
        if (planned.shared) {
          await planned.links.apply(planned.skill.path, proof);
          snapshot = await inspect(request.target);
          const skill = snapshot.library.find((row) => row.id === request.skillId);
          const installed = request.action === "deploy";
          const slot = await planned.links.slot(planned.skill.path);
          if (
            !skill ||
            skill.path !== planned.skill.path ||
            !snapshot.sharedSkillsDir ||
            !!skill.globallyShared !== installed ||
            (installed ? !slot.startsWith("link:") : slot !== "missing")
          )
            throw new Error("Global sharing readback was inconsistent");
        } else {
          snapshot = await globalDeployment.apply(request, planned.plan);
        }
        await cache.remember(snapshot, now());
        return { status: "applied", snapshot };
      }
      const pending = tickets.get(input.ticket);
      tickets.delete(input.ticket);
      if (!pending || now() >= pending.expiresAt)
        return {
          status: "stale",
          message: "Deployment preview expired. Preview the operation again.",
        };
      cache.cancel(pending.target);
      const recheckBy =
        pending.target.platform === "windows" ? now() + windowsRecheckMs : pending.expiresAt;
      const current = await plan(pending);
      if (now() >= recheckBy || current.fingerprint !== pending.fingerprint)
        return { status: "stale", message: "The project changed. Preview the operation again." };
      const win = pending.target.platform === "windows";
      const proof = await runner.physical(
        pending.target,
        current.paths[0]!,
        pending.action === "deploy" ? undefined : current.skill.path,
      );
      if (proof !== current.proof || now() >= recheckBy)
        return { status: "stale", message: "The project changed. Preview the operation again." };
      await cache.invalidate(pending.target, true);
      writing = true;
      if (current.report) {
        const result = decode(reportSchema)(await runner.run(pending.target, current.args));
        const expected = current.report;
        const row = result.targets[0];
        if (
          !result.ok ||
          result.dry_run ||
          result.action !== pending.action ||
          result.project_id !== expected.project_id ||
          !samePath(result.project_path, expected.project_path, win) ||
          result.agents.length !== 1 ||
          result.agents[0] !== pending.agent ||
          result.skills.length !== 1 ||
          result.skills[0] !== current.skill.name ||
          result.targets.length !== 1 ||
          !row ||
          row.agent !== pending.agent ||
          row.shared_by.length !== 1 ||
          row.shared_by[0] !== pending.agent ||
          row.skill !== current.skill.name ||
          !samePath(row.path, current.paths[0]!, win) ||
          row.result !== (pending.action === "deploy" ? "created" : "removed")
        )
          throw new Error("Deployment result is unknown");
      } else {
        await runner.move(
          pending.target,
          current.paths[0]!,
          current.paths[1]!,
          current.skill.path,
          current.proof,
        );
      }
      if (pending.action !== "deploy") await runner.physical(pending.target, current.paths[0]!);
      const installed =
        pending.action === "undeploy"
          ? ""
          : await runner.physical(pending.target, current.paths.at(-1)!, current.skill.path);
      if (current.proof && installed && current.proof !== installed)
        throw new Error("Project skill directory changed");
      const snapshot = await inspect(pending.target);
      const copies = snapshot.projectSkills.filter(
        (row) => row.agent === pending.agent && row.matchedSkillId === pending.skillId,
      );
      const copy = copies[0];
      const expectedPath = current.paths.at(-1)!;
      if (
        snapshot.project?.id !== current.project.id ||
        !snapshot.project.exists ||
        !snapshot.library.some(
          (skill) => skill.id === pending.skillId && samePath(skill.path, current.skill.path, win),
        ) ||
        (pending.action === "undeploy"
          ? copies.length !== 0 ||
            snapshot.projectSkills.some((row) => samePath(row.path, expectedPath, win))
          : copies.length !== 1 ||
            !copy ||
            copy.syncStatus !== "in_sync" ||
            copy.enabled !== (pending.action !== "disable") ||
            !samePath(copy.path, expectedPath, win))
      )
        throw new Error("Deployment readback failed");
      const readback = await runner.digest(pending.target, [
        current.skill.path,
        ...(installed === "link" ? [] : copies.map((row) => row.path)),
      ]);
      if (readback !== current.content) throw new Error("Changed content after deployment");
      if (pending.action === "deploy" && installed !== "link") {
        const files = await runner.copyFiles?.(pending.target, current.skill.path, expectedPath);
        if (files && files.source.digest !== files.destination.digest)
          throw new Error("Deployment content changed");
        await runner.receipt(current.receiptKey(installed), "record", files?.destination.digest);
      }
      if (pending.action === "undeploy" && current.proof !== "link")
        await runner.receipt(current.receiptKey(current.proof), "forget");
      await cache.remember(snapshot, now());
      return { status: "applied", snapshot };
    } catch (error) {
      if (writing && selected) await cache.invalidate(selected);
      else if (selected && !isTargetError(error)) {
        if (isReadError(error) && error.code === "identity_mismatch")
          await cache.invalidate(selected);
        else cache.forgetOnline(selected);
      }
      if (!writing && isReadError(error))
        return { status: "error", code: error.code, message: readMessages[error.code] };
      if (!writing && isTargetError(error))
        return { status: "unsupported", message: error.message };
      return {
        status: writing ? "uncertain" : "error",
        message: writing
          ? "The operation may have changed files. Refresh the target before trying again."
          : "Unable to read or safely change this target. Check its connection, registered project and Infra CLI.",
      };
    } finally {
      if (exclusive) writingEnvironment = undefined;
    }
  };
}
