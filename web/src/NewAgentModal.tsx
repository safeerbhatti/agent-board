import { useState } from 'react';
import type { Agent } from './types';
import { PALETTE, nextFreeColor } from '../../server/palette';
import { PermissionPicker } from './PermissionPicker';
import type { PermMode } from '../../shared/perm';

type Props = { onPickFolder?: (start: string) => Promise<string | null>; agents: Agent[]; onCreate: (a: { name: string; folder: string; color: string; firstMessage: string; permissionMode: PermMode }) => Promise<void> | void; onClose: () => void };

export function NewAgentModal({ agents, onCreate, onClose, onPickFolder }: Props) {
  const taken = agents.map((a) => a.color.toLowerCase());
  const [name, setName] = useState('');
  const [folder, setFolder] = useState(agents[0]?.folder ? `${agents[0].folder.replace(/\/$/, '')}/` : '');
  const [color, setColor] = useState(nextFreeColor(taken) ?? '');
  const [first, setFirst] = useState('');
  const [perm, setPerm] = useState<PermMode>('auto');
  const [error, setError] = useState('');
  const swatches = [...PALETTE.map((c) => ({ c, owner: '' })), ...agents.map((a) => ({ c: a.color, owner: a.name }))]
    .filter((s, i, all) => all.findIndex((x) => x.c === s.c) === i);
  const ownerOf = (c: string) => agents.find((a) => a.color.toLowerCase() === c.toLowerCase())?.name;
  return (
    <div className="modal open" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>New agent</h3>
        <label htmlFor="na-name">Name</label>
        <input id="na-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Site fixes" />
        <label htmlFor="na-folder">Lives in (folder)</label>
        <div className="row" style={{ display: 'flex', gap: 8 }}>
          <input id="na-folder" className="mono" style={{ flex: 1 }} value={folder} onChange={(e) => setFolder(e.target.value)} />
          {onPickFolder && <button type="button" className="btn" onClick={async () => { const p = await onPickFolder(folder); if (p) setFolder(p); }}>Choose…</button>}
        </div>
        <label>Colour</label>
        <div className="sw">
          {swatches.map(({ c }) => {
            const owner = ownerOf(c);
            return <i key={c} data-testid="swatch" data-color={c} className={`${owner ? 'taken' : ''}${color === c ? ' on' : ''}`} style={{ ['--c' as any]: c }}
              title={owner ?? 'Free'} onClick={() => !owner && setColor(c)}>{owner ? owner[0] : ''}</i>;
          })}
        </div>
        <div className="sw-note">Faded colours belong to other agents. Amber is kept for "needs you".</div>
        <PermissionPicker value={perm} onChange={setPerm} />
        <label htmlFor="na-first">First message (optional)</label>
        <input id="na-first" value={first} onChange={(e) => setFirst(e.target.value)} placeholder='e.g. "Read CLAUDE.md and tell me where we left off"' />
        {error && <div className="error">{error}</div>}
        <div className="foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!name.trim() || !color} onClick={async () => {
            try { await onCreate({ name: name.trim(), folder: folder.trim().replace(/\/$/, ''), color, firstMessage: first.trim(), permissionMode: perm }); onClose(); }
            catch (e) { setError((e as Error).message); }
          }}>Create agent</button>
        </div>
      </div>
    </div>
  );
}
