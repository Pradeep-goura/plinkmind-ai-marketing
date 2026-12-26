// What the browser gets from /api/setup, and the flag that lets a new workspace skip the checklist for a while.

export type SetupItem = { id: string; label: string; done: boolean; required: boolean; href: string; fromServer: boolean };
export type SetupData = { items: SetupItem[]; requiredDone: boolean; owner: boolean };

/** Set for the rest of this browser session when the user chooses to skip the checklist. */
export const SKIP_SETUP_KEY = "pm.skipSetup";

/** Tells the menu that something it shows (the steps left, the company name) has changed. */
export const SETUP_CHANGED = "pm:setup-changed";

/** A new workspace opens the checklist until its required items are done. The owner never does. */
export function shouldOpenSetup(data: SetupData | null | undefined): boolean {
  if (!data || data.owner || data.requiredDone) return false;
  try {
    return sessionStorage.getItem(SKIP_SETUP_KEY) !== "1";
  } catch {
    return true;
  }
}
