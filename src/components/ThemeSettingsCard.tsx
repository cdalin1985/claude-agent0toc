import React from 'react';
import { Palette, RotateCcw } from 'lucide-react';
import { GlassCard } from './GlassCard';
import { useTheme } from '../theme/useTheme';
import {
  getThemeDefinition,
  TOC_COLOR_SLOTS,
  TOC_THEME_DEFINITIONS,
} from '../theme/themeTypes';

export const ThemeSettingsCard: React.FC = () => {
  const {
    theme,
    globalTheme,
    userTheme,
    previewTheme,
    activeColors,
    hasCustomColors,
    setUserTheme,
    setUserColor,
    resetUserColors,
  } = useTheme();

  const activeDef = getThemeDefinition(theme);
  const globalDef = getThemeDefinition(globalTheme);

  return (
    <GlassCard className="p-5">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] flex items-center gap-2">
            <Palette size={18} aria-hidden="true" />
            Appearance &amp; Theme
          </h2>
          <p className="text-xs font-[Barlow] text-[#9CA3AF] mt-1">
            Pick your own style, fonts, and motion — then fine-tune any of the 4 colors individually.
          </p>
        </div>

        {userTheme && (
          <button
            type="button"
            className="toc-theme-button shrink-0"
            onClick={() => setUserTheme(null)}
          >
            Follow League ({globalDef.label})
          </button>
        )}
      </div>

      {previewTheme && (
        <p className="text-xs font-[Barlow] text-[#F59E0B] mb-3">
          Admin preview ({getThemeDefinition(previewTheme).label}) is active on this device. End preview in Admin to see your personal theme.
        </p>
      )}

      <div className="toc-theme-grid">
        {TOC_THEME_DEFINITIONS.map((option) => {
          const isSelected = theme === option.value;
          const isLeagueDefault = globalTheme === option.value;

          return (
            <button
              key={option.value}
              type="button"
              onClick={() => setUserTheme(option.value)}
              className={`toc-theme-tile text-left cursor-pointer ${isSelected ? 'is-active' : ''}`}
              aria-pressed={isSelected}
            >
              <div className={option.previewClass} />

              <div>
                <div className="toc-theme-tile__name">
                  <span>{option.label}</span>
                  <span className="toc-theme-tile__tag">{option.tag}</span>
                </div>
                <p className="toc-theme-tile__description mt-1">{option.description}</p>
              </div>

              <div className="toc-theme-badge-row mt-auto">
                {isSelected && <span className="toc-theme-badge is-preview">ACTIVE</span>}
                {isLeagueDefault && <span className="toc-theme-badge is-live">LEAGUE DEFAULT</span>}
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-5 pt-4 border-t border-[#333]">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <div className="text-sm font-semibold font-[Barlow] text-[#E8E2D6]">
              Customize 4 Colors · {activeDef.label}
            </div>
            <p className="text-xs font-[Barlow] text-[#9CA3AF]">
              Text contrast adjusts automatically so buttons and rankings stay readable.
            </p>
          </div>

          <button
            type="button"
            className="toc-theme-button flex items-center gap-1.5 shrink-0"
            disabled={!hasCustomColors}
            onClick={resetUserColors}
          >
            <RotateCcw size={13} aria-hidden="true" />
            Reset colors
          </button>
        </div>

        <div className="toc-color-grid">
          {TOC_COLOR_SLOTS.map((slot) => {
            const value = activeColors[slot.key];
            return (
              <label key={slot.key} className="toc-color-slot">
                <div className="toc-color-slot__top">
                  <span className="toc-color-slot__label">{slot.label}</span>
                  <span className="toc-color-slot__hex">{value}</span>
                </div>
                <input
                  type="color"
                  aria-label={`${slot.label} color`}
                  value={value}
                  onChange={(e) => setUserColor(slot.key, e.target.value)}
                  className="toc-color-slot__picker"
                />
                <span className="toc-color-slot__hint">{slot.hint}</span>
              </label>
            );
          })}
        </div>
      </div>
    </GlassCard>
  );
};
