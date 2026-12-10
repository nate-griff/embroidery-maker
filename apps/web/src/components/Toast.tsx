// Ported from legacy/Embroidery-Maker.html toast (the original MVP, GPL-3.0-or-later)
import { useEffect, useState } from 'react';
import { useEditor } from '../state/store';

const SHOW_MS = 3200;

export function Toast() {
  const toast = useEditor((s) => s.toast);
  const [hiddenId, setHiddenId] = useState<number | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setHiddenId(toast.id), SHOW_MS);
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast || hiddenId === toast.id) return null;
  return (
    <div className="toast" id="toast" role="status">
      {toast.text}
    </div>
  );
}
