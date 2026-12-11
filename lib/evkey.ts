import type { EvDetail } from "./calendar";

/** The key an event row links with (?ev=…): Google's event id, else its start time. Safe on server and client. */
export const evKey = (r: { start: number; detail?: EvDetail }) => r.detail?.id ?? `t${r.start}`;
