import { LOGOS } from "./logos";

function SlackMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="7" y="2" width="3.6" height="20" rx="1.8" />
      <rect x="13.4" y="2" width="3.6" height="20" rx="1.8" />
      <rect x="2" y="7" width="20" height="3.6" rx="1.8" />
      <rect x="2" y="13.4" width="20" height="3.6" rx="1.8" />
    </svg>
  );
}

export function Logo({ name }: { name: string }) {
  if (name === "Slack") return <SlackMark />;
  const l = LOGOS.find((x) => x.name === name);
  return l ? <svg viewBox="0 0 24 24" aria-hidden><path d={l.d} /></svg> : null;
}
