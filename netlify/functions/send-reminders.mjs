import { getDatabase } from "@netlify/database";
import { runDueReminders } from "../lib/scheduler.mjs";
import { refreshWakeIndex, shouldCheckReminders } from "../lib/wake-index.mjs";

export default async function () {
  const now = new Date();
  let db;
  if (now.getUTCHours() === 0 && now.getUTCMinutes() === 7) {
    db = getDatabase();
    await refreshWakeIndex(db, now);
  }
  if (!(await shouldCheckReminders(now))) return;
  const totals = await runDueReminders(db ?? getDatabase());
  if (Object.values(totals).some(Boolean)) console.info("reminder dispatch", totals);
}

export const config = { schedule: "* * * * *" };
