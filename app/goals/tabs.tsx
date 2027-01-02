import Link from "next/link";

/** Two tabs on a page's title line. Goals: Week / Tasks / Look back. Needs you: Needs you / Waiting on. */
export function Tabs({ on, tabs }: { on: string; tabs: { key: string; label: string; href: string }[] }) {
  return (
    <div className="cal-seg" role="tablist">
      {tabs.map((t) => <Link key={t.key} href={t.href} role="tab" aria-selected={on === t.key} className={on === t.key ? "on" : ""}>{t.label}</Link>)}
    </div>
  );
}
export const GoalTabs = ({ on }: { on: "now" | "tasks" | "back" }) => <Tabs on={on} tabs={[{ key: "now", label: "Week", href: "/goals" }, { key: "tasks", label: "Tasks", href: "/goals/tasks" }, { key: "back", label: "Look back", href: "/week" }]} />;
export const NeedsTabs = ({ on, waiting }: { on: "needs" | "waiting"; waiting?: number }) => <Tabs on={on} tabs={[{ key: "needs", label: "Needs you", href: "/needs" }, { key: "waiting", label: `Waiting on${waiting ? ` ${waiting}` : ""}`, href: "/waiting" }]} />;
