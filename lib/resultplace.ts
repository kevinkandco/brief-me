/** The tool an agent result lives in, from its link ("Notion", "GitHub"). Safe to use in the browser. */
export function resultWhere(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/notion\.(so|site|com)\//.test(url)) return "Notion";
  if (/github\.com\//.test(url)) return "GitHub";
  if (/docs\.google\.com\/document/.test(url)) return "Google Docs";
  if (/docs\.google\.com\/spreadsheets/.test(url)) return "Google Sheets";
  if (/mail\.google\.com/.test(url)) return "Gmail";
  if (/linear\.app\//.test(url)) return "Linear";
  if (/slack\.com\//.test(url)) return "Slack";
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}
