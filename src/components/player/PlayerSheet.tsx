import React from 'react';
import { X, Check } from 'lucide-react';

interface PlayerSheetProps {
  title: string;
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}

/** Glass bottom sheet used by all in-player option menus (hdplay4u style, enhanced). */
export const PlayerSheet: React.FC<PlayerSheetProps> = ({ title, icon, onClose, children }) => {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute bottom-[104px] sm:bottom-[120px] left-1/2 -translate-x-1/2 w-[min(460px,calc(100vw-20px))] max-h-[62vh] flex flex-col rounded-3xl bg-[#0b0b0f]/95 backdrop-blur-2xl border border-white/10 shadow-[0_20px_70px_rgba(0,0,0,0.85)] z-50 overflow-hidden animate-sheet-in"
      data-nav-section="player-sheet"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 flex-shrink-0">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          {icon}
          <span>{title}</span>
        </div>
        <button
          type="button"
          aria-label="Close menu"
          data-focusable="true"
          onClick={onClose}
          className="p-1.5 rounded-full bg-white/5 hover:bg-white/15 text-white/80 hover:text-white transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-2 overflow-y-auto no-scrollbar overscroll-contain">{children}</div>
    </div>
  );
};

interface SheetOptionProps {
  label: React.ReactNode;
  sub?: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  badge?: string;
  badgeTone?: 'primary' | 'gold' | 'blue' | 'green';
  icon?: React.ReactNode;
  onSelect: () => void;
}

export const SheetOption: React.FC<SheetOptionProps> = ({
  label,
  sub,
  active,
  disabled,
  badge,
  badgeTone = 'primary',
  icon,
  onSelect,
}) => {
  const badgeClass =
    badgeTone === 'gold'
      ? 'bg-amber-400/20 text-amber-300 border-amber-400/40'
      : badgeTone === 'blue'
      ? 'bg-sky-400/20 text-sky-300 border-sky-400/40'
      : badgeTone === 'green'
      ? 'bg-emerald-400/20 text-emerald-300 border-emerald-400/40'
      : 'bg-white/10 text-white/80 border-white/15';

  return (
    <button
      type="button"
      data-focusable="true"
      disabled={disabled}
      onClick={onSelect}
      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors ${
        active ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 active:bg-white/10'
      } ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
    >
      {icon && <span className="flex-shrink-0 opacity-90">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-sm font-semibold truncate">{label}</span>
          {badge && (
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border leading-none ${badgeClass}`}
            >
              {badge}
            </span>
          )}
        </span>
        {sub && <span className="block text-[11px] text-white/50 truncate mt-0.5">{sub}</span>}
      </span>
      {active && <Check className="w-4 h-4 text-vega-ctaPrimary flex-shrink-0" />}
    </button>
  );
};

interface SheetToggleProps {
  label: string;
  desc?: string;
  checked: boolean;
  icon?: React.ReactNode;
  onToggle: () => void;
}

export const SheetToggle: React.FC<SheetToggleProps> = ({ label, desc, checked, icon, onToggle }) => (
  <button
    type="button"
    data-focusable="true"
    onClick={onToggle}
    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left text-white/90 hover:bg-white/10 transition-colors"
  >
    {icon && <span className="flex-shrink-0 opacity-90">{icon}</span>}
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold">{label}</span>
      {desc && <span className="block text-[11px] text-white/50 mt-0.5">{desc}</span>}
    </span>
    <span
      className={`relative w-10 h-5.5 rounded-full transition-colors flex-shrink-0 ${
        checked ? 'bg-vega-ctaPrimary' : 'bg-white/20'
      }`}
      style={{ height: 22 }}
    >
      <span
        className={`absolute top-0.5 w-[18px] h-[18px] rounded-full bg-black shadow transition-transform ${
          checked ? 'translate-x-[22px]' : 'translate-x-0.5'
        }`}
      />
    </span>
  </button>
);

interface SheetSliderProps {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

export const SheetSlider: React.FC<SheetSliderProps> = ({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}) => (
  <div className="px-3 py-2.5">
    <div className="flex items-center justify-between text-xs font-semibold text-white/80 mb-2">
      <span>{label}</span>
      <span className="font-mono text-white/60">{valueLabel}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full accent-vega-ctaPrimary cursor-pointer"
      data-focusable="true"
    />
  </div>
);

export const SheetDivider: React.FC<{ label?: string }> = ({ label }) => (
  <div className="flex items-center gap-2 px-3 pt-3 pb-1.5">
    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/40">
      {label}
    </span>
    <span className="flex-1 h-px bg-white/10" />
  </div>
);
