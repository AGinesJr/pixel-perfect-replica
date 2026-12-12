/** Persist in-progress interview transcripts so refresh/disconnect never
 * loses a paid session (Tier 1.8). Local only; cleared on feedback. */
export type TranscriptMsg = { role: "interviewer" | "candidate"; text: string };
const PREFIX = "badgester-transcript-v1:";

export function saveTranscript(key: string, history: TranscriptMsg[]): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(history.slice(-80)));
  } catch { /* quota: session continues in memory */ }
}
export function loadTranscript(key: string): TranscriptMsg[] {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is TranscriptMsg =>
        Boolean(m) && typeof m === "object" &&
        ((m as TranscriptMsg).role === "interviewer" || (m as TranscriptMsg).role === "candidate") &&
        typeof (m as TranscriptMsg).text === "string",
    );
  } catch {
    return [];
  }
}
export function clearTranscript(key: string): void {
  try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
}
/** Feedback input: most recent 40 messages, each capped — never reject wholesale. */
export function truncateHistory(history: TranscriptMsg[]): TranscriptMsg[] {
  return history.slice(-40).map((m) => ({ role: m.role, text: m.text.slice(0, 4000) }));
}
