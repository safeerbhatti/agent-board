import { useState } from 'react';
import type { Agent } from './types';
import { PALETTE } from '../../server/palette';
import { PermissionPicker } from './PermissionPicker';
import type { PermMode } from '../../shared/perm';

type Patch = { name: string; folder: string; color: string; brief: string; permission_mode: PermMode };
type Props = { onPickFolder?: (start: string) => Promise<string | null>; agent: Agent; agents: Agent[]; onSave: (id: string, patch: Patch) => Promise<void> | void; onClose: () => void };

export function AgentSettings({ agent, agents, onSave, onClose, onPickFolder }: Props) {
  const [v, setV] = useState<Patch>({ name: agent.name, folder: agent.folder, color: agent.color, brief: agent.brief, permission_mode: agent.permission_mode ?? 'default' });
  const [error, setError] = useState('');
  const others = agents.filter((a) => a.id !== agent.id).map((a) => a.color.toLowerCase());
  const colours = [agent.color, ...PALETTE].filter((c, i, all) => all.indexOf(c) === i);
  const set = (k: keyof Patch) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <div className="modal open" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{agent.name} settings</h3>
        <label htmlFor="as-name">Name</label><input id="as-name" value={v.name} onChange={set('name')} />
        <label htmlFor="as-folder">Lives in (folder)</label><div style={{ display: 'flex', gap: 8 }}><input id="as-folder" className="mono" style={{ flex: 1 }} value={v.folder} onChange={set('folder')} />
          {onPickFolder && <button type="button" className="btn" onClick={async () => { const p = await onPickFolder(v.folder); if (p) setV({ ...v, folder: p }); }}>Choose…</button>}</div>
        <label>Colour</label>
        <div className="sw">
          {colours.map((c) => <i key={c} className={`${others.includes(c.toLowerCase()) ? 'taken' : ''}${v.color === c ? ' on' : ''}`} style={{ ['--c' as any]: c }}
            onClick={() => !others.includes(c.toLowerCase()) && setV({ ...v, color: c })} />)}
        </div>
        <PermissionPicker value={v.permission_mode} onChange={(m) => setV({ ...v, permission_mode: m })} />
        <label htmlFor="as-brief">Brief</label>
        <textarea id="as-brief" value={v.brief} onChange={set('brief')} placeholder="Who this agent is, what it handles, its rules. Given to every new chat." />
        {error && <div className="error">{error}</div>}
        <div className="foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={async () => { try { await onSave(agent.id, v); onClose(); } catch (e) { setError((e as Error).message); } }}>Save</button>
        </div>
      </div>
    </div>
  );
}
