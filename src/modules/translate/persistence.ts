import { config } from "../../../package.json";
import type { TranslationTaskData } from "../../types";

const key = config.prefsPrefix + ".pendingJobs";

export function loadSavedTranslationData() {
  const saved = Zotero.Prefs.get(key, true);
  if (!saved) return;
  try {
    const list: TranslationTaskData[] = JSON.parse(String(saved));
    addon.data.task.translationTaskList = list.filter(
      (job) =>
        job.pdfId && (job.status === "queued" || job.status === "translating"),
    );
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

export function restoreUnfinishedTasks() {
  const manager = addon.data.task;
  manager.translationGlobalQueue = manager.translationTaskList.filter(
    (task) => {
      if (Zotero.Items.get(task.attachmentId)) return true;
      task.status = "failed";
      task.error = "Source attachment is unavailable.";
      return false;
    },
  );
  return manager.translationGlobalQueue.length;
}

export function saveTranslationData() {
  const pending = addon.data.task.translationTaskList.filter(
    (job) => job.status === "queued" || job.status === "translating",
  );
  Zotero.Prefs.set(key, JSON.stringify(pending), true);
}
