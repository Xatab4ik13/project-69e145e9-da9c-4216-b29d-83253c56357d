import { createApp } from "./app";
import { sql } from "./db";
import { refreshSavedClasses } from "./class-refresh";
import { runReminders } from "./push";
import { runClientReminders } from "./rustore";

const app = createApp(sql, { secureCookie: process.env.COOKIE_SECURE === "true" });
const port = Number(process.env.PORT ?? 4000);
const hostname = process.env.HOST ?? "127.0.0.1";
Bun.serve({ port, hostname, fetch: app.fetch });
setInterval(() => runReminders(sql).catch((e) => console.error("reminders", e)), 60_000);
setInterval(() => runClientReminders(sql).catch((e) => console.error("client reminders", e)), 60_000);
const refreshClasses = () => refreshSavedClasses(sql).catch((e) => console.error("class refresh", e instanceof Error ? e.message : e));
void refreshClasses();
setInterval(refreshClasses, 10 * 60_000);
console.log(`Aquarius API on http://${hostname}:${port}`);
