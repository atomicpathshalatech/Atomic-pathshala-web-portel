"use strict";

/** The keys and right-click menu people expect; the app has no menu bar to provide them. */
const { Menu } = require("electron");

const ZOOM_MIN = -3;
const ZOOM_MAX = 4;

function addShortcuts(win) {
  const wc = win.webContents;
  const zoom = (level) => wc.setZoomLevel(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, level)));
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const key = input.key.toLowerCase();
    const ctrl = (input.control || input.meta) && !input.alt;
    let action = null;
    if (key === "f5" || (ctrl && key === "r")) action = () => wc.reload();
    else if (key === "f11") action = () => win.setFullScreen(!win.isFullScreen());
    else if (ctrl && (key === "=" || key === "+")) action = () => zoom(wc.getZoomLevel() + 0.5);
    else if (ctrl && key === "-") action = () => zoom(wc.getZoomLevel() - 0.5);
    else if (ctrl && key === "0") action = () => zoom(0);
    if (!action) return;
    event.preventDefault();
    action();
  });
}

/** Cut / copy / paste in text boxes only: page content (tests, notes) gets no extra copy command. */
function addEditMenu(win) {
  win.webContents.on("context-menu", (_event, params) => {
    if (!params.isEditable) return;
    Menu.buildFromTemplate([
      { role: "undo", enabled: params.editFlags.canUndo },
      { type: "separator" },
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { role: "selectAll" },
    ]).popup({ window: win });
  });
}

module.exports = { addShortcuts, addEditMenu };
