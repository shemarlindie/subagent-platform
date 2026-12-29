import { onVisibilityChange } from "../../shared/utils/document-visibility.ts";

/** The browser state the controller reads, which tests replace. */
export type PanelEnvironment = {
  /** Hosts without history still serialize edits. */
  undo?: boolean;
  hidden(): boolean;
  wide(): boolean;
  /** Calls `listener` when the panel is shown or hidden; returns an unsubscribe. */
  onVisibilityChange?(listener: () => void): () => void;
};

export const browserEnvironment: PanelEnvironment = {
  hidden: () => document.hidden,
  wide: () => window.innerWidth > 640,
  onVisibilityChange,
};
