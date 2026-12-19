// Weeks run Monday to Sunday in the posting time zone. A week is named by its ISO number, such as 2026-W51.
const DAY = 86400000;
export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The local date of a moment, as a UTC midnight, so that date arithmetic is free of time zones. */
const localDate = (now: Date, offsetMin: number) => {
  const l = new Date(now.getTime() + offsetMin * 60000);
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()));
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function weekIdOf(monday: string) {
  // The week belongs to the year its Thursday is in.
  const thursday = new Date(new Date(`${monday}T00:00:00Z`).getTime() + 3 * DAY);
  const firstDay = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return `${thursday.getUTCFullYear()}-W${String(Math.floor((thursday.getTime() - firstDay) / (7 * DAY)) + 1).padStart(2, "0")}`;
}

/** The week a campaign started now belongs to. On a weekend there is too little time left, so it is the next one. */
export function weekFor(now: Date, offsetMin: number) {
  const today = localDate(now, offsetMin);
  const weekday = (today.getUTCDay() + 6) % 7;
  const monday = iso(new Date(today.getTime() + (weekday >= 5 ? 7 - weekday : -weekday) * DAY));
  return { weekStart: monday, weekId: weekIdOf(monday) };
}

/** The moment local Monday begins. */
export const weekBegins = (weekStart: string, offsetMin: number) => new Date(new Date(`${weekStart}T00:00:00Z`).getTime() - offsetMin * 60000);

/** First day that can still be used: 0 is Monday, 6 is Sunday, and 7 or more means the week is over. */
export function firstOpenDay(weekStart: string, now: Date, offsetMin: number) {
  return Math.max(0, Math.round((localDate(now, offsetMin).getTime() - new Date(`${weekStart}T00:00:00Z`).getTime()) / DAY));
}

/** Keeps every post inside the week. Posts planned for days that have passed are spread over the days left. */
export function fitDays<T extends { day: number }>(posts: T[], first: number): T[] {
  let moved = 0;
  const left = 7 - first;
  return posts.map((p) => (p.day >= first && p.day <= 6 ? p : { ...p, day: first + (moved++ % left) }));
}
