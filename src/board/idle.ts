// Nothing for Escape to undo inside Excalidraw: the selection tool with nothing picked, typed, cropped or open.
export const idle = (state: Record<string, unknown>) =>
  ((state.activeTool as { type?: string } | undefined)?.type ?? "selection") === "selection"
  && !Object.values((state.selectedElementIds as Record<string, boolean> | undefined) ?? {}).some(Boolean)
  && ["editingTextElement", "newElement", "croppingElementId", "openMenu", "openPopup", "openDialog", "openSidebar", "contextMenu", "editingGroupId", "activeEmbeddable"].every(key => !state[key]);
