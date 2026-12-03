/** Phone push via ntfy (https://ntfy.sh). Returns false when no channel is configured. */
export async function pushToPhone(title: string, message: string, url?: string): Promise<boolean> {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) return false;
  const headers: Record<string, string> = { Title: title, Priority: "high", Tags: "rotating_light" };
  if (url) headers.Click = url;
  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, { method: "POST", headers, body: message });
  return res.ok;
}
