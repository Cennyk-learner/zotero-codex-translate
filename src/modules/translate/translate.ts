import type { TranslationTaskData } from "../../types";
import { getPref } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { jobFolder, runWorker } from "./local-worker";
import { updateTaskInList } from "./task-manager";

async function importResult(
  task: TranslationTaskData,
  source: Zotero.Item,
  mode: "dual" | "translation",
) {
  // This title is set in Zotero's initial import transaction. A restart between
  // importing a file and tagging it can therefore find the same attachment.
  const marker = "CodexPDF-" + task.pdfId + "-" + mode;
  const search = new Zotero.Search({ libraryID: source.libraryID });
  search.addCondition("joinMode", "any");
  search.addCondition("tag", "is", marker);
  search.addCondition("title", "is", marker);
  const [existing] = await search.search();
  const base =
    task.attachmentFilename.replace(/\.pdf$/i, "") +
    "_" +
    task.targetLanguage +
    "_" +
    mode;
  const attachment = existing
    ? Zotero.Items.get(existing)
    : await Zotero.Attachments.importFromFile({
        file: PathUtils.join(jobFolder(task.pdfId), "output", mode + ".pdf"),
        parentItemID: source.parentItemID || undefined,
        collections: source.parentItemID ? undefined : source.getCollections(),
        libraryID: source.libraryID,
        title: marker,
        fileBaseName: base,
        contentType: "application/pdf",
      });
  attachment.addTag("BabelDOC_translated");
  attachment.addTag(marker);
  attachment.setField("title", base + ".pdf");
  await attachment.saveTx();
  return attachment.id;
}

export async function translatePDF(task: TranslationTaskData) {
  updateTaskInList(task.pdfId, {
    status: "translating",
    stage: "queued",
    stageCurrent: undefined,
    stageTotal: undefined,
    progress: 0,
    error: "",
  });
  const source = Zotero.Items.get(task.attachmentId);
  if (!source || !source.isPDFAttachment())
    throw new Error(getString("task-no-pdf"));
  const currentPath = await source.getFilePathAsync();
  if (currentPath) task.attachmentPath = currentPath;
  const result = await runWorker("run", task.pdfId, task, (status) => {
    if (
      task.status === "translating" &&
      (status.progress !== task.progress ||
        status.stage !== task.stage ||
        status.stageCurrent !== task.stageCurrent ||
        status.stageTotal !== task.stageTotal)
    )
      updateTaskInList(task.pdfId, {
        stage: status.stage,
        stageCurrent: status.stageCurrent,
        stageTotal: status.stageTotal,
        progress: status.progress,
      });
  });
  if (!addon.data.alive) return;
  const modes: ("dual" | "translation")[] =
    task.translateMode === "all"
      ? ["dual", "translation"]
      : [task.translateMode === "dual" ? "dual" : "translation"];
  updateTaskInList(task.pdfId, { stage: "importing" });
  const ids: number[] = [];
  for (const mode of modes) {
    if (result.files?.[mode] !== mode + ".pdf")
      throw new Error("Missing " + mode + " PDF");
    ids.push(await importResult(task, source, mode));
  }
  updateTaskInList(task.pdfId, {
    status: "success",
    stage: "completed",
    progress: 100,
    resultAttachmentId: ids[0],
  });
  // Zotero's storage now owns both documents. Keep only lightweight diagnostics.
  await IOUtils.remove(PathUtils.join(jobFolder(task.pdfId), "output"), {
    recursive: true,
    ignoreAbsent: true,
  }).catch((error) => ztoolkit.log(error));
  if (getPref("autoOpenPDF")) {
    for (const id of ids) {
      try {
        await Zotero.Reader.open(id);
      } catch (error) {
        ztoolkit.log(error);
      }
    }
  }
}
