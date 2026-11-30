import { useEffect, useState } from 'react';

/** A title that turns into a text box while `editing`; Enter saves, Escape or an unchanged value cancels. */
export function EditableTitle({ title, editing, onSave, onDone, className }: { title: string; editing: boolean; onSave: (t: string) => void; onDone: () => void; className?: string }) {
  const [v, setV] = useState(title);
  useEffect(() => { if (editing) setV(title); }, [editing, title]);
  if (!editing) return <div className={className}>{title}</div>;
  const finish = (save: boolean) => { const t = v.trim(); if (save && t && t !== title) onSave(t); onDone(); };
  return (
    <input className="rename" autoFocus value={v} onClick={(e) => e.stopPropagation()} onChange={(e) => setV(e.target.value)} onBlur={() => finish(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') finish(false); }} />
  );
}
