import { updateDay } from "./requests";

/**
 * Saves presses of − and + for one day at a time. Presses made while one is being saved go together in the next save, so
 * all count and none meets its own older version.
 */
export function createPressQueue() {
  let press: { rowId: string; wantedMl: number; version: number; running: boolean } | null = null;
  return {
    /** Adds to the save that is running. False when none is. */
    join(capacityMl: number) {
      if (!press?.running) return false;
      press.wantedMl = capacityMl;
      return true;
    },
    /** Resolves with the litres that were saved last. */
    async save(row: { id: string; version: number }, capacityMl: number) {
      // Until the page has the new numbers, only the last answer knows the version. It never goes down.
      const version = press?.rowId === row.id ? Math.max(press.version, row.version) : row.version;
      const current = { rowId: row.id, wantedMl: capacityMl, version, running: true };
      press = current;
      try {
        let savedMl: number;
        do {
          savedMl = current.wantedMl;
          current.version = (await updateDay(row.id, { operation: "CAPACITY", expectedVersion: current.version, capacityMl: savedMl, source: "QUICK_ADJUST" })).version;
        } while (savedMl !== current.wantedMl);
        return savedMl;
      } finally {
        current.running = false;
      }
    },
  };
}
