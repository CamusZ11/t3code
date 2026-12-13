// @effect-diagnostics nodeBuiltinImport:off - Native file staging and content verification run only in the desktop process.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import type { SkillManagerTarget } from "@t3tools/contracts";

const manifest = Schema.Struct({
  digest: Schema.String,
  files: Schema.Array(Schema.Struct({ name: Schema.String, hash: Schema.String })),
});
const compareSchema = Schema.Struct({ source: manifest, destination: manifest });
type Comparison = typeof compareSchema.Type;
type Expected = { source: string; destination: string; proof: string };
type Physical = (target: SkillManagerTarget, path: string, library: string) => Promise<string>;
export type CopyFiles = (
  target: SkillManagerTarget,
  library: string,
  path: string,
  expected?: Expected,
) => Promise<Comparison & { releaseBackup?: () => Promise<void> }>;

export function diffFiles({ source, destination }: Comparison) {
  const before = new Map(destination.files.map((row) => [row.name, row.hash]));
  const after = new Map(source.files.map((row) => [row.name, row.hash]));
  return {
    added: [...after.keys()].filter((name) => !before.has(name)).sort(),
    removed: [...before.keys()].filter((name) => !after.has(name)).sort(),
    modified: [...after.keys()]
      .filter((name) => before.has(name) && before.get(name) !== after.get(name))
      .sort(),
  };
}

const fail = () => {
  throw new Error("Skill contents changed or could not be safely compared");
};
const requireMatch = (actual: string, expected: string) => {
  if (actual !== expected) fail();
};

async function localManifest(root: string, checkPath: (path: string) => Promise<void>) {
  await checkPath(root);
  const files: { name: string; hash: string }[] = [];
  const folders: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    for (const part of (await NodeFSP.readdir(dir)).sort()) {
      if (/[\0\r\n\\]/.test(part)) fail();
      const path = NodePath.join(dir, part);
      const name = NodePath.relative(root, path);
      const stat = await NodeFSP.lstat(path);
      if (stat.isDirectory()) {
        folders.push(name);
        await visit(path);
      } else {
        if (!stat.isFile() || stat.nlink !== 1) fail();
        const file = await NodeFSP.open(
          path,
          NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW,
        );
        try {
          const hash = NodeCrypto.createHash("sha256").update(String(stat.mode & 0o777) + ":");
          for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
          files.push({ name, hash: hash.digest("hex") });
        } finally {
          await file.close();
        }
      }
    }
  };
  await visit(root);
  if (!files.some((row) => row.name === "SKILL.md")) fail();
  return {
    files,
    digest: NodeCrypto.createHash("sha256")
      .update(JSON.stringify({ files, folders }))
      .digest("hex"),
  };
}

// All Windows comparisons and the swap run on the selected machine. No file contents cross SSH.
const scanWindows = String.raw`
function Scan($root){
 for($q=$root;$q;$q=[IO.Path]::GetDirectoryName($q)){
  $d=Get-Item -LiteralPath $q -Force
  if(!$d.PSIsContainer -or ($d.Attributes -band 1024)){throw 'unsafe'}
 }
 $files=@()
 $lines=@()
 $stack=[Collections.Stack]::new()
 $stack.Push((Get-Item -LiteralPath $root -Force))
 while($stack.Count){
  foreach($f in $stack.Pop().GetFileSystemInfos()){
   if($f.Attributes -band 1024){throw 'link'}
   $name=$f.FullName.Substring($root.Length+1).Replace('\','/')
   if($f -is [IO.DirectoryInfo]){$stack.Push($f);$lines+=('/'+$name);continue}
   $hash=(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
   if(!$hash){throw 'missing'}
   $files+=@{name=$name;hash=$hash}
   $lines+=($hash+' '+$name)
  }
 }
 if($files.name -cnotcontains 'SKILL.md'){throw 'missing'}
 [array]::Sort($lines,[StringComparer]::Ordinal)
 $bytes=[Text.Encoding]::UTF8.GetBytes(($lines -join [char]10))
 $sum=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-','').ToLowerInvariant()
 return @{files=$files;digest=$sum}
}
function Pair {return @{source=(Scan $src);destination=(Scan $dst)}}
`;
const guardWindows = String.raw`
function Match($p,$digest){
 if((Scan $p).digest -cne $digest){throw 'changed'}
}
function Guard($p){
 Match $p $old
 $ticks=(Get-Item -LiteralPath $p -Force).CreationTimeUtc.Ticks
 $md=(Get-Item -LiteralPath (Join-Path $p 'SKILL.md') -Force).CreationTimeUtc.Ticks
 if(('copy:'+$ticks+':'+$md) -cne $proof){throw 'replaced'}
}
$tmp=Join-Path ([IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($dst))) $id
$stage=Join-Path $tmp 'stage'
$backup=Join-Path $tmp 'original'
`;
const replaceWindows = String.raw`
Guard $dst
Match $src $new
$null=New-Item -ItemType Directory -Path $tmp
Copy-Item -LiteralPath $src -Destination $stage -Recurse -Force
Match $stage $new
Match $src $new
Guard $dst
[IO.Directory]::Move($dst,$backup)
try{
 Guard $backup
 [IO.Directory]::Move($stage,$dst)
}catch{
 [IO.Directory]::Move($backup,$dst)
 throw
}
Match $dst $new
`;
const releaseWindows = String.raw`
Match $dst $new
Guard $backup
[IO.Directory]::Delete($backup,$true)
[IO.Directory]::Delete($tmp)
[Console]::Write('true')
`;

export function createCopyFiles(
  physical: Physical,
  checkPath: (path: string, absent?: boolean) => Promise<void>,
  windows: (target: SkillManagerTarget, script: string) => Promise<unknown>,
  windowsPath: (path: string) => string,
  psString: (value: string) => string,
): CopyFiles {
  return async (target, library, path, expected) => {
    if (target.platform === "windows") {
      const parameters =
        "$src=" + psString(windowsPath(library)) + ";$dst=" + psString(windowsPath(path)) + ";";
      const write = expected
        ? "$new=" +
          psString(expected.source) +
          ";$old=" +
          psString(expected.destination) +
          ";$proof=" +
          psString(expected.proof) +
          ";$id='.t3-copy-" +
          NodeCrypto.randomUUID() +
          "';" +
          guardWindows
        : "";
      const pair = Schema.decodeUnknownSync(compareSchema)(
        await windows(
          target,
          parameters +
            scanWindows +
            write +
            (expected ? replaceWindows : "") +
            "ConvertTo-Json -InputObject (Pair) -Depth 5 -Compress",
        ),
      );
      for (const row of [pair.source, pair.destination]) {
        if (
          !/^[a-f0-9]{64}$/.test(row.digest) ||
          !row.files.some((file) => file.name === "SKILL.md") ||
          row.files.some(
            (file) =>
              !/^[a-f0-9]{64}$/i.test(file.hash) ||
              file.name
                .split("/")
                .some((part) => !part || part === "." || part === ".." || /[\\:\0\r\n]/.test(part)),
          ) ||
          new Set(row.files.map((file) => file.name.toLowerCase())).size !== row.files.length
        )
          fail();
      }
      if (!expected) return pair;
      return {
        ...pair,
        releaseBackup: async () => {
          if ((await windows(target, parameters + scanWindows + write + releaseWindows)) !== true)
            fail();
        },
      };
    }
    const scan = (dir: string) => localManifest(dir, checkPath);
    const pair = async () => ({ source: await scan(library), destination: await scan(path) });
    if (!expected) return pair();
    const guard = async () => {
      requireMatch(await physical(target, path, library), expected.proof);
      requireMatch((await scan(path)).digest, expected.destination);
    };
    await guard();
    requireMatch((await scan(library)).digest, expected.source);
    const temp = await NodeFSP.mkdtemp(
      NodePath.join(NodePath.dirname(NodePath.dirname(path)), ".t3-copy-"),
    );
    const stage = NodePath.join(temp, "stage");
    const backup = NodePath.join(temp, "original");
    await NodeFSP.cp(library, stage, {
      recursive: true,
      verbatimSymlinks: true,
      force: false,
      errorOnExist: true,
    });
    requireMatch((await scan(stage)).digest, expected.source);
    requireMatch((await scan(library)).digest, expected.source);
    await guard();
    await NodeFSP.rename(path, backup);
    const verifyOriginal = async () => {
      const stat = await NodeFSP.lstat(backup, { bigint: true });
      requireMatch(`copy:${stat.dev}:${stat.ino}:${stat.birthtimeNs}`, expected.proof);
      requireMatch((await scan(backup)).digest, expected.destination);
    };
    try {
      await verifyOriginal();
      await checkPath(path, true);
      await NodeFSP.rename(stage, path);
    } catch (error) {
      await checkPath(path, true);
      await NodeFSP.rename(backup, path);
      throw error;
    }
    const current = await pair();
    requireMatch(current.destination.digest, expected.source);
    return {
      ...current,
      releaseBackup: async () => {
        requireMatch((await scan(path)).digest, expected.source);
        await verifyOriginal();
        await NodeFSP.rm(backup, { recursive: true });
        await NodeFSP.rmdir(temp);
      },
    };
  };
}
