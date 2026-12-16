"use client";

import { useEffect } from "react";

/**
 * Stops a file dropped outside a drop zone from opening in the tab (which would leave the page,
 * abort uploads and lose typed text). Drop zones call preventDefault themselves, so they still work.
 */
export function useBlockFileDrop() {
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      // Shows the "can't drop here" cursor instead of a copy cursor.
      if (e.type === "dragover") e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);
}
