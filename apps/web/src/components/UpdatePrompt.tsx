import { dismissUpdate, useUpdate } from '../pwa/updateState';
import { strings } from '../strings';
import '../styles/update.css';

/**
 * "A new version is ready. Tap to refresh." Shown only once a new build is waiting, with "Later" to
 * hide it (#39). After the tap it reads "Updating…" until the page reloads.
 */
export function UpdatePrompt() {
  const ready = useUpdate((s) => s.ready);
  const accept = useUpdate((s) => s.accept);
  const busy = useUpdate((s) => s.busy);
  // The live region is always there, so screen readers announce the button when it appears.
  return (
    <div role="status" aria-live="polite">
      {ready && accept && (
        <div className="updatebar">
          <button
            type="button"
            className="updatebar-go"
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : accept}
          >
            {busy ? strings.update.busy : strings.update.ready}
          </button>
          {!busy && (
            <button type="button" className="updatebar-later" onClick={dismissUpdate}>
              {strings.update.later}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
