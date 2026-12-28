import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuthStore } from '../../stores/authStore';
import { useTheme } from '../../theme/useTheme';
import { TOC_THEME_DEFINITIONS, type TocTheme } from '../../theme/themeTypes';

export function AdminThemeSwitcher() {
  const location = useLocation();
  const { profile } = useAuthStore();
  const {
    theme,
    globalTheme,
    previewTheme,
    setPreviewTheme,
    clearPreviewTheme,
    setGlobalThemeLocally,
  } = useTheme();

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const canManage = profile?.role === 'admin' || profile?.role === 'super_admin';
  const isAdminPage = location.pathname === '/admin';

  const statusText = useMemo(() => {
    if (message) return message;
    if (previewTheme) return `Previewing ${previewTheme} only on this device. League default is ${globalTheme}.`;
    return `League default theme is ${globalTheme}. Players can also pick their own theme & colors in Settings.`;
  }, [globalTheme, message, previewTheme]);

  if (!canManage || !isAdminPage) return null;

  async function applyGlobally(nextTheme: TocTheme) {
    setSaving(true);
    setMessage('');

    try {
      const { data: row, error: readError } = await supabase
        .from('league_settings')
        .select('id')
        .limit(1)
        .maybeSingle();

      if (readError) throw readError;
      if (!row?.id) throw new Error('No league_settings row found.');

      const { data: updated, error: updateError } = await supabase
        .from('league_settings')
        .update({ theme_name: nextTheme })
        .eq('id', row.id)
        .select('id');

      if (updateError) throw updateError;
      if (!updated?.length) {
        throw new Error('Only a super admin can change the league default theme.');
      }

      setGlobalThemeLocally(nextTheme);
      clearPreviewTheme();
      setMessage(`Applied ${nextTheme} as the league default. Players following the league default will see it after refresh.`);
    } catch (error) {
      console.error('[AdminThemeSwitcher] Failed to apply global theme', error);
      setMessage(error instanceof Error ? error.message : 'Failed to apply theme globally.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="glass-card toc-theme-admin-panel mx-4 mt-3">
      <div className="toc-theme-admin-panel__header">
        <div>
          <div className="toc-theme-admin-panel__title">League Default Theme</div>
          <p className="toc-theme-admin-panel__subtitle">
            Preview any theme locally or set the league-wide default. Individual players can also choose their own theme and 4 custom colors in Settings.
          </p>
        </div>
      </div>

      <div className="toc-theme-grid">
        {TOC_THEME_DEFINITIONS.map((option) => {
          const isCurrent = theme === option.value;
          const isGlobal = globalTheme === option.value;
          const isPreview = previewTheme === option.value;

          return (
            <article key={option.value} className={`toc-theme-tile ${isCurrent ? 'is-active' : ''}`}>
              <div className={option.previewClass} />

              <div>
                <div className="toc-theme-tile__name">
                  <span>{option.label}</span>
                  <span className="toc-theme-tile__tag">{option.tag}</span>
                </div>
                <p className="toc-theme-tile__description mt-1">{option.description}</p>
              </div>

              <div className="toc-theme-badge-row">
                {isCurrent && <span className="toc-theme-badge is-preview">ACTIVE NOW</span>}
                {isGlobal && <span className="toc-theme-badge is-live">LEAGUE DEFAULT</span>}
                {isPreview && <span className="toc-theme-badge is-preview">LOCAL PREVIEW</span>}
              </div>

              <div className="toc-theme-actions">
                <button
                  type="button"
                  className="toc-theme-button"
                  disabled={saving}
                  onClick={() => {
                    setPreviewTheme(option.value);
                    setMessage(`Previewing ${option.label} only on this device.`);
                  }}
                >
                  Preview for me
                </button>

                <button
                  type="button"
                  className="toc-theme-button toc-theme-button--primary"
                  disabled={saving}
                  onClick={() => applyGlobally(option.value)}
                >
                  {saving ? 'Saving…' : 'Set as league default'}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="toc-theme-button"
          disabled={saving || !previewTheme}
          onClick={() => {
            clearPreviewTheme();
            setMessage('Preview ended. You are back to your active theme.');
          }}
        >
          End preview
        </button>

        <button
          type="button"
          className="toc-theme-button toc-theme-button--danger"
          disabled={saving}
          onClick={() => applyGlobally('classic')}
        >
          Revert league default to Classic
        </button>
      </div>

      <p className="toc-theme-admin-panel__status mt-3">{statusText}</p>
    </section>
  );
}
