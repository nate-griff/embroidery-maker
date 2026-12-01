import { useUpdate } from '../pwa/updateState';
import { strings } from '../strings';
import '../styles/update.css';

/** "A new version is ready. Tap to refresh." Shown only once a new build is waiting. */
export function UpdatePrompt() {
  const ready = useUpdate((s) => s.ready);
  const accept = useUpdate((s) => s.accept);
  if (!ready || !accept) return null;
  return (
    <button type="button" className="updatebar" onClick={accept}>
      {strings.update.ready}
    </button>
  );
}
