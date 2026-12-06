import { isWindowAlive } from "../../utils/window";
import { config } from "../../../package.json";
import { getString } from "../../utils/locale";
import { saveTranslationData } from "./persistence";
import type { TranslationTaskData } from "../../types";
import { getTranslateModeLabel, getTranslateModelLabel } from "../../config";
import { Language } from "../language/types";
import { getLanguageName } from "../language";
import { showDialog } from "../../utils/dialog";
import { startQueueProcessing } from "./task";
import { jobFolder } from "./local-worker";

/**
 * 显示翻译任务列表的弹窗
 */
let opening: Promise<void> | undefined;

export function showTaskManager() {
  return (opening ??= openTaskManager().finally(() => {
    opening = undefined;
  }));
}

async function openTaskManager() {
  // 创建对话框
  if (isWindowAlive(addon.data.task.window)) {
    addon.data.task.window?.focus();
    refresh();
  } else {
    const windowArgs = {
      _initPromise: Zotero.Promise.defer(),
    };
    const win = Zotero.getMainWindow().openDialog(
      `chrome://${config.addonRef}/content/taskManager.xhtml`,
      `${config.addonRef}-taskManager`,
      `chrome,centerscreen,resizable,status,dialog=no`,
      windowArgs,
    )!;
    await windowArgs._initPromise.promise;
    addon.data.task.window = win;
    addon.data.task.tableHelper = new ztoolkit.VirtualizedTable(win!)
      .setContainerId("table-container")
      .setProp({
        id: "manager-table",
        // Do not use setLocale, as it modifies the Zotero.Intl.strings
        // Set locales directly to columns
        columns: [
          {
            dataKey: "parentItemTitle",
            label: getString("column-item"),
            fixedWidth: false,
          },
          {
            dataKey: "attachmentFilename",
            label: getString("column-attachment"),
            fixedWidth: false,
          },
          {
            dataKey: "targetLanguage",
            label: getString("column-target-language"),
            fixedWidth: false,
          },
          {
            dataKey: "translateModel",
            label: getString("column-translate-model"),
            fixedWidth: false,
          },
          {
            dataKey: "reasoningEffort",
            label: getString("codex-effort"),
            fixedWidth: false,
          },
          {
            dataKey: "translateMode",
            label: getString("column-translate-mode"),
            fixedWidth: false,
          },
          {
            dataKey: "pdfId",
            label: getString("column-pdfId"),
            fixedWidth: false,
          },
          {
            dataKey: "status",
            label: getString("column-status"),
            fixedWidth: false,
          },
          {
            dataKey: "stage",
            label: getString("column-stage"),
            fixedWidth: false,
          },
          {
            dataKey: "progress",
            label: getString("column-progress"),
            fixedWidth: false,
          },
          {
            dataKey: "error",
            label: getString("column-error"),
            fixedWidth: false,
          },
        ].map((column) =>
          Object.assign(column, {
            label: column.label,
          }),
        ),
        showHeader: true,
        multiSelect: false,
        staticColumns: false,
        disableFontSizeScaling: true,
      })
      .setProp("getRowCount", () => addon.data.task.translationTaskList.length)
      .setProp("getRowData", (index) => {
        const task = addon.data.task.translationTaskList[index];
        return {
          status: getStatusText(task.status),
          progress:
            task.status === "translating" &&
            ["Automatic Term Extraction", "Translate Paragraphs"].includes(
              task.stage || "",
            ) &&
            task.stageTotal &&
            task.stageCurrent != null
              ? `${task.progress ?? 0}% (${task.stageCurrent}/${task.stageTotal})`
              : `${task.progress ?? 0}%`,
          parentItemTitle: task.parentItemTitle || "-",
          attachmentFilename: task.attachmentFilename || "",
          targetLanguage:
            getLanguageName(task.targetLanguage, Zotero.locale as Language) ||
            "",
          translateModel: [
            getTranslateModelLabel(task.translateModel),
            task.serviceTier === "fast" ? "Fast" : "",
          ]
            .filter(Boolean)
            .join(" · "),
          reasoningEffort: task.reasoningEffort || getString("codex-default"),
          translateMode: getTranslateModeLabel(task.translateMode) || "",
          stage: getStageText(task.stage) || "",
          pdfId: task.pdfId || "-",
          error: task.error || "-",
          resultAttachmentId: task.resultAttachmentId?.toString() || "",
        };
      })
      .setProp("onActivate", () => {
        const tasks = getSelectedTasks();
        if (tasks.length > 0) {
          const task = tasks[0];
          if (task.pdfId) {
            new ztoolkit.Clipboard().addText(task.pdfId, "text/unicode").copy();
            showDialog({
              title: getString("task-copy-success"),
            });
          }
        }
        return true;
      })
      .setProp(
        "getRowString",
        (index) =>
          addon.data.task.translationTaskList[index].parentItemTitle || "",
      )
      .render();
    const refreshButton = win.document.querySelector(
      "#refresh",
    ) as HTMLButtonElement;
    const copyPdfIdButton = win.document.querySelector(
      "#copy-pdf-id",
    ) as HTMLButtonElement;
    const cancelButton = win.document.querySelector(
      "#cancel",
    ) as HTMLButtonElement;
    const viewPdfButton = win.document.querySelector(
      "#view-pdf",
    ) as HTMLButtonElement;
    const retryButton = win.document.querySelector(
      "#retry",
    ) as HTMLButtonElement;
    const feedbackButton = win.document.querySelector(
      "#feedback",
    ) as HTMLButtonElement;
    const clearButton = win.document.querySelector(
      "#clearQueue",
    ) as HTMLButtonElement;
    clearButton.addEventListener("click", (ev) => {
      addon.data.task.translationGlobalQueue = [];
      addon.data.task.translationTaskList =
        addon.data.task.translationTaskList.filter(
          (task) => task.status === "translating",
        );
      saveTranslationData();
      refresh();
    });
    viewPdfButton.addEventListener("click", (ev) => {
      const tasks = getSelectedTasks();
      if (tasks.length > 0) {
        const task = tasks[0];
        if (task.resultAttachmentId) {
          const resultAttachment = Zotero.Items.get(task.resultAttachmentId);
          if (resultAttachment) {
            Zotero.Reader.open(resultAttachment.id);
          }
        } else {
          showDialog({
            title: getString("task-uncomplete"),
          });
        }
      } else {
        showDialog({
          title: getString("task-select-tip"),
        });
      }
    });

    retryButton.addEventListener("click", (ev) => {
      const tasks = getSelectedTasks();
      if (tasks.length > 0) {
        const task = tasks[0];
        if (task.status === "failed") {
          if (
            addon.data.task.translationTaskList.some(
              (other) =>
                other !== task &&
                other.attachmentId === task.attachmentId &&
                ["queued", "translating"].includes(other.status),
            )
          )
            return;
          updateTaskInList(task.pdfId, {
            status: "queued",
            stage: "queued",
            progress: 0,
            error: "",
          });
          addon.data.task.translationGlobalQueue.unshift(task);

          startQueueProcessing();
          refresh();

          showDialog({
            title: getString("task-retry-success"),
          });
        } else {
          showDialog({
            title: getString("task-retry-tip"),
          });
        }
      } else {
        showDialog({
          title: getString("task-select-tip"),
        });
      }
    });

    feedbackButton.addEventListener("click", async () => {
      const [task] = getSelectedTasks();
      if (!task) return showDialog({ title: getString("task-select-tip") });
      const dir = jobFolder(task.pdfId);
      if (await IOUtils.exists(dir)) Zotero.launchFile(dir);
      else showDialog({ title: getString("task-uncomplete") });
    });

    refreshButton.addEventListener("click", (ev) => {
      refresh();
    });
    copyPdfIdButton.addEventListener("click", (ev) => {
      const tasks = getSelectedTasks();
      if (tasks.length > 0) {
        const task = tasks[0];
        if (task.pdfId) {
          new ztoolkit.Clipboard().addText(task.pdfId, "text/unicode").copy();
          showDialog({
            title: getString("task-copy-success"),
          });
        }
      } else {
        showDialog({
          title: getString("task-select-tip"),
        });
      }
    });
    cancelButton.addEventListener("click", (ev) => {
      const tasks = getSelectedTasks();
      if (tasks.length > 0) {
        const task = tasks[0];
        if (task.status === "queued") {
          cancelTask(task);
          refresh();
          showDialog({
            title: getString("task-cancel-success"),
          });
        } else {
          showDialog({
            title: getString("task-cancel-tip"),
          });
        }
      } else {
        showDialog({
          title: getString("task-select-tip"),
        });
      }
    });
    createWindowBoundInterval(
      () => {
        refresh();
      },
      500,
      win,
    );
  }
}

async function updateTable() {
  const keys =
    addon.data.task.tableHelper?.treeInstance.selection.selected?.keys() || [];
  let id = undefined;
  for (const key of keys) {
    id = key;
  }
  return new Promise<void>((resolve) => {
    addon.data.task.tableHelper?.render(id, (_: any) => {
      resolve();
    });
  });
}

async function refresh() {
  await updateTable();
}

// Helper function to update a task in the translationTaskList
export function updateTaskInList(
  id: string,
  updates: Partial<
    Pick<
      TranslationTaskData,
      | "status"
      | "stage"
      | "stageCurrent"
      | "stageTotal"
      | "progress"
      | "resultAttachmentId"
      | "error"
    >
  >,
) {
  const task = addon.data.task.translationTaskList.find(
    (item) => item.pdfId === id,
  );
  if (!task) return;
  Object.assign(task, updates);
  saveTranslationData();
}

function getSelectedTasks() {
  const keys =
    addon.data.task.tableHelper?.treeInstance.selection.selected?.keys() || [];
  const datas = [];
  for (const key of keys) {
    const data = addon.data.task.translationTaskList[key];
    if (data) datas.push(data);
  }
  return datas;
}

function cancelTask(task: TranslationTaskData) {
  const queue = addon.data.task.translationGlobalQueue;
  const index = queue.findIndex((t) => t.pdfId === task.pdfId);
  if (index < 0) return;
  queue.splice(index, 1);
  updateTaskInList(task.pdfId, { status: "canceled", stage: "", progress: 0 });
}

/**
 * Creates a recurring interval that automatically cleans up when the window is closed
 * @param callback Function to execute at each interval
 * @param delay Time in milliseconds between executions
 * @param window Window to attach the interval to
 * @returns Interval ID that can be used with clearInterval if needed
 */
export function createWindowBoundInterval(
  callback: () => void,
  delay: number,
  window: Window,
): ReturnType<typeof setInterval> {
  const intervalId = setInterval(callback, delay);

  // Add unload listener to clean up the interval when the window closes
  window.addEventListener(
    "unload",
    () => {
      clearInterval(intervalId);
    },
    { once: true },
  );

  return intervalId;
}

function getStatusText(status?: string) {
  const statusMap: Record<string, string> = {
    queued: getString("task-status-queued"),
    translating: getString("task-status-translating"),
    success: getString("task-status-success"),
    failed: getString("task-status-failed"),
    canceled: getString("task-status-canceled"),
  };

  if (!status) return "";

  return statusMap[status];
}

function getStageText(stage?: string) {
  if (!stage) return "";
  const translationMap: { [key: string]: string } = {
    queued: getString("task-stage-queued"),
    importing: getString("task-stage-importing"),
    downloading: getString("task-stage-downloading"),
    completed: getString("task-stage-completed"),
    "Parse PDF and Create Intermediate Representation": getString(
      "task-stage-parse-pdf",
    ),
    DetectScannedFile: getString("task-stage-DetectScannedFile"),
    "Parse Page Layout": getString("task-stage-ParseLayout"),
    "Parse Paragraphs": getString("task-stage-ParseParagraphs"),
    "Parse Formulas and Styles": getString("task-stage-ParseFormulasAndStyles"),
    "Remove Char Descent": getString("task-stage-RemoveCharDescent"),
    "Translate Paragraphs": getString("task-stage-TranslateParagraphs"),
    "Automatic Term Extraction": getString("task-stage-ExtractGlossary"),
    Typesetting: getString("task-stage-Typesetting"),
    "Add Fonts": getString("task-stage-AddFonts"),
    "Generate drawing instructions": getString(
      "task-stage-GenerateDrawingInstructions",
    ),
    "Subset font": getString("task-stage-SubsetFont"),
    "Save PDF": getString("task-stage-SavePDF"),
    "prepare file download": getString("task-stage-prepareFileDownload"),
    "Prepare File Download": getString("task-stage-SavePDF"),
    "Parse Table": getString("task-stage-ParseTable"),
    "Waiting in line": getString("task-stage-WaitingInLine"),
    "Create Task": getString("task-stage-CreateTask"),
  };

  return translationMap[stage] || stage;
}
