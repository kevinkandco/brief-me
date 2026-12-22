/** A newsletter in a block or a Focus is a task with this key. Safe to import anywhere, including the browser. */
export const READ = "read:";
export const isReadKey = (k: string | null | undefined) => !!k?.startsWith(READ);
export const threadOfKey = (k: string) => k.slice(READ.length);
/** A block or Focus that is only newsletters: it's called Reading, not Focus. */
export const allReading = (tasks: { key: string }[]) => tasks.length > 0 && tasks.every((t) => isReadKey(t.key));
