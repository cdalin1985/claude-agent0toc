import React from 'react';

interface ToggleRowProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

/**
 * One switch row. Shared across notification and privacy cards so every toggle
 * keeps consistent touch targets, ARIA semantics, and spacing.
 */
export function ToggleRow({
  icon,
  title,
  description,
  checked,
  disabled,
  onChange,
}: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between py-3 border-b border-white/5 last:border-0">
      <div className="flex items-center gap-3 min-w-0">
        <span className="text-[#9CA3AF] shrink-0">{icon}</span>
        <div className="min-w-0">
          <div className="font-[Barlow] font-medium text-[#E8E2D6] text-sm">{title}</div>
          <div className="text-[#9CA3AF] text-xs font-[Barlow]">{description}</div>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={[
          'w-12 h-6 rounded-full transition-colors relative shrink-0 ml-3',
          checked ? 'bg-[#C62828]' : 'bg-[#333]',
          disabled ? 'opacity-40' : '',
        ].join(' ')}
      >
        <div className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${checked ? 'translate-x-6' : 'translate-x-0.5'}`} />
      </button>
    </div>
  );
}
