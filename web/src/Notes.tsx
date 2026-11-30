import { useEffect, useState } from 'react';
import { safeMarkdown } from './markdown';
import { api } from './api';

const NOTES = ['Goals', 'Offers', 'People'] as const;

export function Notes({ onError }: { onError: (m: string) => void }) {
  const [name, setName] = useState<(typeof NOTES)[number]>('Goals');
  const [md, setMd] = useState('');
  const [edit, setEdit] = useState(false);
  const [decision, setDecision] = useState('');
  const fail = (e: unknown) => onError((e as Error).message);
  const load = () => api<{ md: string }>('GET', `/api/notes/${name}`).then((r) => setMd(r.md)).catch(fail);
  useEffect(() => { setEdit(false); load(); }, [name]);
  // Notes are written by agents too: never render raw HTML from them.
  const html = safeMarkdown(md);
  return (
    <div className="notes" style={{ padding: '14px 16px', overflow: 'auto', flex: 1 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <div className="tabs" style={{ marginLeft: 0 }}>
          {NOTES.map((n) => <button key={n} className={n === name ? 'on' : ''} onClick={() => setName(n)}>{n}</button>)}
        </div>
        <span style={{ flex: 1 }} />
        {name === 'Goals' && (
          <div className="addrow" style={{ width: 420 }}>
            <input placeholder="New decision (one line)" value={decision} onChange={(e) => setDecision(e.target.value)} />
            <button className="btn" onClick={() => decision.trim() && api('POST', '/api/decision', { text: decision.trim() }).then(() => { setDecision(''); load(); }).catch(fail)}>+ Decision</button>
          </div>
        )}
        {edit ? (
          <button className="btn primary" onClick={() => api('PUT', `/api/notes/${name}`, { md }).then(() => setEdit(false)).catch(fail)}>Save</button>
        ) : (
          <button className="btn" onClick={() => setEdit(true)}>Edit</button>
        )}
      </div>
      {edit ? (
        <textarea className="mono" style={{ width: '100%', minHeight: '70vh', background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 8, padding: 12 }}
          value={md} onChange={(e) => setMd(e.target.value)} />
      ) : (
        <div className="md" style={{ maxWidth: 820, lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </div>
  );
}
