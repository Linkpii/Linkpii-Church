// "3 hours ago", "Yesterday", "12 days ago" — for showing when a church was
// last active. The exact date and time go in a tooltip (see exactTime).
export function timeAgo(value: string | Date, now: Date = new Date()): string {
  const seconds = Math.floor((now.getTime() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

export function exactTime(value: string | Date): string {
  return new Date(value).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// green = used this week, amber = quiet for 1–4 weeks, red = a month or more
// (or never since tracking began).
export type SeenTone = "active" | "quiet" | "inactive";
export function seenTone(value: string | Date | null, now: Date = new Date()): SeenTone {
  if (!value) return "inactive";
  const days = (now.getTime() - new Date(value).getTime()) / 86_400_000;
  return days < 7 ? "active" : days < 30 ? "quiet" : "inactive";
}

export const SEEN_DOT: Record<SeenTone, string> = {
  active: "bg-success",
  quiet: "bg-warning",
  inactive: "bg-danger",
};
