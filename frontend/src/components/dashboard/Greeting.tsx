import type { Greeting as G } from "./greetingText";

// One line when the width allows, wrapping naturally when it doesn't. The emoji is
// glued to the last word (no-break space inside a nowrap span) so it never sits on a line alone.
export function Greeting({ g }: { g: G }) {
  const [lead, rest] = g.name ? g.hello.split(g.name) : [g.hello, ""];
  // The last word of the line (it may be the highlighted part) travels with the emoji.
  const tail = /^([\s\S]*\s)(\S+)$/.exec(g.post);
  return (
    <h1 className="nd-greet" data-tone={g.tone}>
      {lead}
      {g.name && <span className="nd-name">{g.name}</span>}
      {rest}{" "}
      <span className="nd-say">
        {g.pre}
        {tail ? (
          <>
            <mark className="nd-fx">{g.fx}</mark>
            {tail[1]}
            <span className="nd-glue">{tail[2]}{" "}<span className="nd-emoji" aria-hidden="true">{g.emoji}</span></span>
          </>
        ) : (
          <span className="nd-glue"><mark className="nd-fx">{g.fx}</mark>{g.post}{" "}<span className="nd-emoji" aria-hidden="true">{g.emoji}</span></span>
        )}
      </span>
    </h1>
  );
}
