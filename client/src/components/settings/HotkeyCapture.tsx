import { formatHotkey, type HotkeyMap } from '@/services/hotkeys';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';
import { Tip } from '@/components/ui/tooltip';

export function HotkeyCaptureButton({ action, label, listening, onListen, fullWidth }: {
  action: keyof HotkeyMap;
  label?: string;
  listening: string | null;
  onListen: (a: string | null) => void;
  fullWidth?: boolean;
}) {
  const hotkeys = useStore((s) => s.hotkeys);
  const setHotkey = useStore((s) => s.setHotkey);
  const showToast = useStore((s) => s.showToast);
  const active = listening === action;

  return (
    <Tip content={active ? 'Press the new key. Esc cancels.' : 'Click to change this shortcut'} wrapTrigger={fullWidth}>
      <div className={fullWidth ? 'w-full' : ''}>
        <button
          type="button"
          data-testid={`hotkey-${action}`}
          onClick={() => onListen(active ? null : action)}
          onKeyDown={(e) => {
            if (!active) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') { onListen(null); return; }
            const ok = setHotkey(action, e.code);
            if (!ok) showToast('That key is already used or cannot be bound.', 'error');
            onListen(null);
          }}
          onBlur={() => { if (active) onListen(null); }}
          className={cn(
            'min-w-[110px] rounded-md border px-3 py-1.5 text-center font-mono text-xs transition-colors',
            fullWidth && 'h-10 w-full',
            active ? 'border-accent bg-accent/15 text-accent' : 'border-white/[0.09] bg-bg/70 text-ink hover:border-accent/40',
          )}
        >
          {active ? (label || 'Press a key...') : formatHotkey(hotkeys[action])}
        </button>
      </div>
    </Tip>
  );
}

export function HotkeyRow({ action, label, description, listening, onListen }: {
  action: keyof HotkeyMap;
  label: string;
  description?: string;
  listening: string | null;
  onListen: (a: string | null) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
      </div>
      <HotkeyCaptureButton action={action} listening={listening} onListen={onListen} />
    </div>
  );
}
