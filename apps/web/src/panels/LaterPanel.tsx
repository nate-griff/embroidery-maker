// Stand-in for tools that arrive in later stages; the heading is the tool's legacy panel title.
import type { ToolId } from '../state/store';
import { strings } from '../strings';

export function LaterPanel({ tool }: { tool: ToolId }) {
  const title = (strings.tools as Record<string, string>)[tool] ?? tool;
  return (
    <>
      <h3>{title}</h3>
      <p className="tip">{strings.later.body}</p>
    </>
  );
}
