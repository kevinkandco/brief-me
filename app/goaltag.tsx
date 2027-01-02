import type { GoalTone } from "@/lib/goalline";
import "./goaltag.css";

/** The small square: orange quiet, teal moving, grey even. One look for a goal everywhere. */
export const GoalSquare = ({ tone = "even" }: { tone?: GoalTone | string }) => <i className={`gq ${tone}`} aria-hidden />;
/** Square + name, for a row on any screen. */
export function GoalMark({ name, tone = "even", className = "" }: { name: string; tone?: GoalTone | string; className?: string }) {
  return <span className={`gq-tag ${className}`}><GoalSquare tone={tone} /><span>{name}</span></span>;
}
