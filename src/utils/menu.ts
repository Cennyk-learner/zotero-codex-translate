export const MENU_IDS = {
  toolbar: "zotero-tb-codexpdf",
  itemTranslate: "zotero-itemmenu-codexpdf-translate",
  viewSeparator: "zotero-menuview-codexpdf-translate-separator",
  viewTasks: "zotero-menuview-codexpdf-translate-menuitem",
} as const;

export function removeMenuElement(doc: Document, id: string): void {
  doc.getElementById(id)?.remove();
}

export function removeKnownMenuElements(doc: Document): void {
  Object.values(MENU_IDS).forEach((id) => removeMenuElement(doc, id));
}
