import type { Greeting as G } from "./greetingText";

// One line when the width allows, wrapping naturally when it doesn't. The emoji is
// joined to the last word with a no-break space so it never sits on a line alone.
export function Greeting({ g }: { g: G }) {
  const [lead, rest] = g.name ? g.hello.split(g.name) : [g.hello, ""];
  return (
    <h1 className="nd-greet" data-tone={g.tone}>
      {lead}
      {g.name && <span className="nd-name">{g.name}</span>}
      {rest}{" "}
      <span className="nd-say">
        {g.pre}
        <mark className="nd-fx">{g.fx}</mark>
        {g.post}
      </span>
      {" "}
      <span className="nd-emoji" aria-hidden="true">{g.emoji}</span>
    </h1>
  );
}
