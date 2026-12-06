import { UITool } from "zotero-plugin-toolkit";
import { getString } from "../utils/locale";
import { showTaskManager } from "./translate/task-manager";

export function registerToolbar(document: Document) {
  const ui = new UITool();
  const toolbarIcon = `chrome://${addon.data.config.addonRef}/content/icons/icon.svg`;
  const ariaBtn = ui.createElement(document, "toolbarbutton", {
    id: "zotero-tb-codexpdf",
    removeIfExists: true,
    attributes: {
      class: "zotero-tb-button",
      tooltiptext: getString("menuView-tasks"),
      style: `list-style-image: url(${toolbarIcon})`,
    },
    listeners: [
      {
        type: "click",
        listener: () => {
          showTaskManager();
        },
      },
    ],
  });
  const toolbarNode = document.getElementById("zotero-tb-note-add");
  if (toolbarNode) {
    toolbarNode.after(ariaBtn);
  }
}
