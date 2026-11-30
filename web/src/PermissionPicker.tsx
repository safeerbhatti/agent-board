import { PERM_MODES, type PermMode } from '../../shared/perm';

/** Ask me / Auto / Full access, with a one-line explanation each. */
export function PermissionPicker({ value, onChange }: { value: PermMode; onChange: (m: PermMode) => void }) {
  return (
    <fieldset className="perm">
      <legend>Permissions</legend>
      {PERM_MODES.map((p) => (
        <label key={p.id} className={value === p.id ? 'on' : ''}>
          <input type="radio" name="perm" value={p.id} checked={value === p.id} onChange={() => onChange(p.id)} />
          {p.label}{p.id === 'auto' ? ' (recommended)' : ''} <span className="hint">{p.hint}</span>
        </label>
      ))}
    </fieldset>
  );
}
