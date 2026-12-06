export type Action = "openCommandPalette" | "newTicket" | "toggleSidebar";

/** Global shortcuts. The command palette is how agents reach every action without the mouse. */
export const keybindings: Record<string, Action> = {
	"Ctrl+K": "openCommandPalette",
	"Ctrl+N": "newTicket",
	"Ctrl+B": "toggleSidebar",
};
