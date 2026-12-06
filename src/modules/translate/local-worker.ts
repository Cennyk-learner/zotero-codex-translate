import { version } from "../../../package.json";
import workerSource from "../../../addon/content/worker.py";
import type { TranslationTaskData } from "../../types";
import { getPref } from "../../utils/prefs";
import { getString } from "../../utils/locale";

type WorkerStatus = {
  state: "running" | "ready" | "failed";
  stage?: string;
  stageCurrent?: number;
  stageTotal?: number;
  progress?: number;
  error?: string;
  message?: string;
  files?: Partial<Record<"dual" | "translation", string>>;
};

function processAPI() {
  try {
    return ChromeUtils.importESModule(
      "resource://gre/modules/Subprocess.sys.mjs",
    ).Subprocess;
  } catch {
    return (ChromeUtils as any).import("resource://gre/modules/Subprocess.jsm")
      .Subprocess;
  }
}

function baseFolder() {
  return PathUtils.join(PathUtils.profileDir, addon.data.config.addonRef);
}

export function jobFolder(id: string) {
  if (!/^[a-z0-9-]{8,64}$/i.test(id))
    throw new Error("Invalid translation job ID.");
  return PathUtils.join(baseFolder(), "jobs", id);
}

let workerFile: Promise<string> | undefined;
async function unpackWorker() {
  const target = PathUtils.join(baseFolder(), "runtime-" + version);
  await IOUtils.makeDirectory(target, { createAncestors: true });
  const path = PathUtils.join(target, "worker.py");
  await IOUtils.writeUTF8(path, workerSource, { tmpPath: path + ".tmp" });
  return path;
}

async function runtimeCommand() {
  const configured = getPref("runtimePath")?.trim();
  if (configured)
    return Zotero.isWin ? configured.replace(/\//g, "\\") : configured;
  try {
    return await processAPI().pathSearch(Zotero.isWin ? "uv.exe" : "uv");
  } catch {
    const home = Services.dirsvc.get("Home", Ci.nsIFile).path;
    const candidates = [
      PathUtils.join(home, ".local", "bin", Zotero.isWin ? "uv.exe" : "uv"),
    ];
    if (!Zotero.isWin)
      candidates.push(
        "/opt/homebrew/bin/uv",
        "/usr/local/bin/uv",
        "/usr/bin/uv",
      );
    for (const path of candidates) if (await IOUtils.exists(path)) return path;
    throw new Error(getString("codex-runtime-missing"));
  }
}

async function readStatus(folder: string): Promise<WorkerStatus | undefined> {
  const path = PathUtils.join(folder, "status.json");
  if (!(await IOUtils.exists(path))) return;
  return JSON.parse(await IOUtils.readUTF8(path));
}

async function drain(pipe: { readString: () => Promise<string> }) {
  let tail = "",
    data;
  while ((data = await pipe.readString())) tail = (tail + data).slice(-2500);
  return tail;
}

export async function runWorker(
  action: "check" | "run",
  id: string,
  settings: Partial<TranslationTaskData>,
  progress?: (value: WorkerStatus) => void,
) {
  const folder = jobFolder(id);
  await IOUtils.makeDirectory(folder, { createAncestors: true });
  await IOUtils.writeUTF8(
    PathUtils.join(folder, "request.json"),
    JSON.stringify({ ...settings, codexPath: getPref("codexPath") || "" }),
    { tmpPath: PathUtils.join(folder, "request.tmp") },
  );
  const command = await runtimeCommand();
  workerFile ??= unpackWorker().catch((e) => {
    workerFile = undefined;
    throw e;
  });
  const script = await workerFile;
  const args = /(?:^|[\\/])uv(?:\.exe)?$/i.test(command)
    ? [
        "run",
        "--no-project",
        "--isolated",
        "--python",
        "3.12",
        "--with",
        "babeldoc==0.8.1",
        "python",
      ]
    : [];
  args.push("-I", script, action, folder);
  const proc = await processAPI().call({
    command,
    arguments: args,
    workdir: folder,
    stderr: "pipe",
    environmentAppend: true,
    environment: { PYTHONUTF8: "1", UV_NO_PROGRESS: "1" },
  });
  let polling = false;
  const timer = setInterval(async () => {
    if (polling || !progress || !addon.data.alive) return;
    polling = true;
    try {
      const status = await readStatus(folder);
      if (status?.state === "running") progress(status);
    } catch (error) {
      ztoolkit.log(error);
    } finally {
      polling = false;
    }
  }, 900);
  try {
    const [result, , detail] = await Promise.all([
      proc.wait(),
      drain(proc.stdout),
      drain(proc.stderr),
    ]);
    const status = await readStatus(folder);
    if (result.exitCode !== 0 || status?.state !== "ready") {
      throw new Error(
        status?.error || detail.trim() || getString("pref-test-failed"),
      );
    }
    return status;
  } finally {
    clearInterval(timer);
  }
}

export function newJobID() {
  return Services.uuid.generateUUID().toString().slice(1, -1);
}

export async function checkRuntime() {
  const id = newJobID();
  try {
    return (
      (
        await runWorker("check", id, {
          translateModel: getPref("translateModel"),
          reasoningEffort: getPref("reasoningEffort"),
          serviceTier: getPref("serviceTier"),
        })
      ).message || ""
    );
  } finally {
    await IOUtils.remove(jobFolder(id), {
      recursive: true,
      ignoreAbsent: true,
    }).catch((e) => ztoolkit.log(e));
  }
}
