import { useEditor } from '../state/store';
import { strings } from '../strings';

export function SaveWarning() {
  const failed = useEditor((s) => s.saveFailed);
  if (!failed) return null;
  return (
    <div className="warnbar" role="alert">
      {strings.saveWarning}
    </div>
  );
}
