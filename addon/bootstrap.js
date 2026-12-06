/* global APP_SHUTDOWN, Components, Services, Zotero */

// Independent bootstrap implementation, 2026-12-06.
// See content/NOTICE.txt for upstream credits and the Zotero lifecycle documentation.
let contentRegistration;

function install() {}
function uninstall() {}

function startup({ rootURI }) {
  const base = Services.io.newURI(rootURI);
  const { classes, interfaces } = Components;
  const registrar = classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(interfaces.amIAddonManagerStartup);
  const manifest = Services.io.newURI(base.resolve("manifest.json"));
  const mapping = ["content", "__addonRef__", base.resolve("content/")];
  contentRegistration = registrar.registerChrome(manifest, [mapping]);

  try {
    const scope = { rootURI };
    scope._globalThis = scope;
    const entry = base.resolve("content/scripts/__addonRef__.js");
    Services.scriptloader.loadSubScript(entry, scope);
    // Zotero finishes UI initialization after the bootstrap hook returns.
    Zotero.__addonInstance__.hooks
      .onStartup()
      .catch((error) => Zotero.logError(error));
  } catch (error) {
    contentRegistration.destruct();
    contentRegistration = undefined;
    throw error;
  }
}

function onMainWindowLoad(context) {
  return Zotero.__addonInstance__?.hooks.onMainWindowLoad(context.window);
}

function onMainWindowUnload(context) {
  return Zotero.__addonInstance__?.hooks.onMainWindowUnload(context.window);
}

function shutdown(_extension, reason) {
  const hooks = Zotero.__addonInstance__?.hooks;
  if (reason === APP_SHUTDOWN) {
    hooks?.onAppShutdown();
    return;
  }
  try {
    hooks?.onShutdown();
  } finally {
    contentRegistration?.destruct();
    contentRegistration = undefined;
  }
}
