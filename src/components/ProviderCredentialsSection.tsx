import React, { useEffect, useState, useCallback } from 'react';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Select } from './ui/select';
import { Key, CheckCircle, AlertCircle, Loader2, Trash2, Eye, EyeOff, ExternalLink, Shield, HardDrive } from 'lucide-react';
import { getAiCredentials, type AiCredentialsResponse } from '../lib/aiCredentialsApi';
import { fetchSetupStatus, type SetupStatusResponse } from '../lib/setupStatusApi';
import { getLocalCredential, saveLocalCredential, removeLocalCredential, getLocalPreference, setLocalPreference, maskApiKey } from '../lib/providerCredentialStore';
import { type ProviderCredentialId, type ProviderPreference, type ProviderStatus, ALL_PROVIDER_IDS, PROVIDER_DEFS } from '../lib/providerCredentialTypes';

type StatusType = 'success' | 'error' | 'info' | null;

export function ProviderCredentialsSection() {
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<{ type: StatusType; message: string }>({ type: null, message: '' });
  const [setupStatus, setSetupStatus] = useState<SetupStatusResponse | null>(null);
  const [aiCredentials, setAiCredentials] = useState<AiCredentialsResponse | null>(null);
  const [keys, setKeys] = useState<Record<ProviderCredentialId, string>>({ gemini: '', deepseek: '', massive: '', alpha_vantage: '', logo_dev: '' });
  const [showKeys, setShowKeys] = useState<Record<ProviderCredentialId, boolean>>({ gemini: false, deepseek: false, massive: false, alpha_vantage: false, logo_dev: false });
  const [saving, setSaving] = useState<Record<ProviderCredentialId, boolean>>({ gemini: false, deepseek: false, massive: false, alpha_vantage: false, logo_dev: false });

  const refreshData = useCallback(async () => {
    setLoading(true);
    try { const [setup, ai] = await Promise.allSettled([fetchSetupStatus(), getAiCredentials()]); if (setup.status === 'fulfilled') setSetupStatus(setup.value); if (ai.status === 'fulfilled') setAiCredentials(ai.value); } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { void refreshData(); }, [refreshData]);

  const hostedDefaults: Record<ProviderCredentialId, boolean> = {
    gemini: setupStatus?.ai?.serverKey?.configured ?? false, deepseek: false,
    massive: setupStatus?.pricing?.massive?.configured ?? false,
    alpha_vantage: setupStatus?.pricing?.alphaVantage?.configured ?? false,
    logo_dev: (setupStatus?.logoProvider?.serverKey?.configured || setupStatus?.logoProvider?.clientKey?.configured) ?? false,
  };

  const userKeyConfigured = (pid: ProviderCredentialId): boolean => {
    if (pid === 'gemini' || pid === 'deepseek') { if (!aiCredentials?.provider) return false; return (aiCredentials.provider === pid && !!aiCredentials.apiKeyLast4) || !!getLocalCredential(pid); }
    return !!getLocalCredential(pid);
  };

  const userKeyLast4 = (pid: ProviderCredentialId): string | null => {
    if (pid === 'gemini' || pid === 'deepseek') { if (aiCredentials?.provider === pid && aiCredentials.apiKeyLast4) return aiCredentials.apiKeyLast4; return getLocalCredential(pid)?.last4 ?? null; }
    return getLocalCredential(pid)?.last4 ?? null;
  };

  const providerStatuses = ALL_PROVIDER_IDS.map((id): ProviderStatus => {
    const def = PROVIDER_DEFS[id];
    return { providerId: id, label: def.label, description: def.description, hasHostedDefault: hostedDefaults[id], userKeyConfigured: userKeyConfigured(id), apiKeyLast4: userKeyLast4(id), lastUpdated: null, storageType: def.storageType, preference: getLocalPreference(id), signUpUrl: def.signUpUrl };
  });

  const isLocalProvider = (providerId: ProviderCredentialId): boolean => PROVIDER_DEFS[providerId].storageType === 'local-only';

  const handleSaveLocal = useCallback(async (providerId: ProviderCredentialId) => {
    const trimmed = keys[providerId].trim();
    if (!trimmed) { setStatusMessage({ type: 'error', message: 'Enter an API key first.' }); return; }
    setSaving(prev => ({ ...prev, [providerId]: true }));
    try {
      saveLocalCredential(providerId, trimmed);
      setKeys(prev => ({ ...prev, [providerId]: '' }));
      setShowKeys(prev => ({ ...prev, [providerId]: false }));
      await refreshData();
      setStatusMessage({ type: 'success', message: PROVIDER_DEFS[providerId].label + ' key saved.' });
    } catch (error) { setStatusMessage({ type: 'error', message: error instanceof Error ? error.message : 'Failed to save key.' }); }
    finally { setSaving(prev => ({ ...prev, [providerId]: false })); }
  }, [keys, refreshData]);

  const handleRemoveLocal = useCallback(async (providerId: ProviderCredentialId) => {
    setSaving(prev => ({ ...prev, [providerId]: true }));
    try { removeLocalCredential(providerId); setKeys(prev => ({ ...prev, [providerId]: '' })); setShowKeys(prev => ({ ...prev, [providerId]: false })); await refreshData(); setStatusMessage({ type: 'info', message: PROVIDER_DEFS[providerId].label + ' key removed.' }); }
    finally { setSaving(prev => ({ ...prev, [providerId]: false })); }
  }, [refreshData]);

  const handlePreferenceChange = useCallback((providerId: ProviderCredentialId, pref: ProviderPreference) => { setLocalPreference(providerId, pref); void refreshData(); }, [refreshData]);

  if (loading) {
    return React.createElement(Card, { className: "rounded-control" },
      React.createElement(CardContent, { className: "flex items-center justify-center py-12" },
        React.createElement(Loader2, { className: "h-6 w-6 animate-spin text-mute" })
      )
    );
  }

    const modeLabel = setupStatus?.mode === 'hosted' ? 'Hosted Mode' : setupStatus?.mode === 'self-hosted' ? 'Self-Hosted Mode' : 'Development Mode';

  const modeGuidance = setupStatus?.mode === 'hosted'
    ? 'Nexus Hosted provides pre-configured defaults for some providers. You can override with your own keys at any time.'
    : setupStatus?.mode === 'self-hosted'
    ? 'Self-hosted instances require your own provider keys. Free tiers are available for Massive, Alpha Vantage, and Logo.dev.'
    : 'In development, configure provider keys via .env.local for server providers, or enter keys below for local-only providers.';

  return React.createElement(React.Fragment, null,
    React.createElement("div", { className: "mb-4 rounded-control border border-line bg-soft p-3 text-[13px] text-link " },
      React.createElement("div", { className: "flex items-center gap-2 mb-1" },
        React.createElement(Key, { className: "h-4 w-4 shrink-0" }),
        React.createElement("span", { className: "font-medium" }, modeLabel)
      ),
      React.createElement("p", null, modeGuidance)
    ),
    React.createElement(Card, { className: "rounded-control" },
      React.createElement(CardHeader, null,
        React.createElement("div", { className: "flex items-center gap-2" },
          React.createElement(Key, { className: "h-5 w-5 text-ink " }),
          React.createElement(CardTitle, null, "Provider Credentials")
        ),
        React.createElement(CardDescription, null, "Configure your own API keys for each provider, or use Nexus-hosted defaults when available.")
      ),
    React.createElement(CardContent, { className: "space-y-4" },
      statusMessage.type ? React.createElement("div", { className: "rounded-control border px-3 py-2 text-sm " + (statusMessage.type === 'success' ? 'border-line bg-soft text-link ' : statusMessage.type === 'error' ? 'border-loss/30 bg-loss-soft text-loss ' : 'border-line bg-soft text-link ') },
        React.createElement("div", { className: "flex items-center gap-2" },
          statusMessage.type === 'success' ? React.createElement(CheckCircle, { className: "h-4 w-4 shrink-0" }) : null,
          statusMessage.type === 'error' ? React.createElement(AlertCircle, { className: "h-4 w-4 shrink-0" }) : null,
          React.createElement("span", null, statusMessage.message)
        )
      ) : null,
      React.createElement("div", { className: "space-y-3" },
        providerStatuses.map(ps => React.createElement("div", { key: ps.providerId, className: "rounded-control border border-line bg-card p-4 " },
          React.createElement("div", { className: "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between" },
            React.createElement("div", { className: "flex-1 space-y-1" },
              React.createElement("div", { className: "flex items-center gap-2" },
                React.createElement("h3", { className: "text-sm font-semibold text-ink " }, ps.label),
                ps.hasHostedDefault ? React.createElement("span", { className: "inline-flex items-center gap-1 rounded-full bg-soft px-2 py-0.5 text-[13px] font-medium text-link " }, React.createElement(Shield, { className: "h-3 w-3" }), " Hosted available") : null,
                ps.userKeyConfigured ? React.createElement("span", { className: "inline-flex items-center gap-1 rounded-full bg-soft px-2 py-0.5 text-[13px] font-medium text-link " }, "Your key") : null,
                !ps.hasHostedDefault && !ps.userKeyConfigured ? React.createElement("span", { className: "inline-flex rounded-full bg-track px-2 py-0.5 text-[13px] font-medium text-mute " }, "Missing") : null
              ),
              React.createElement("p", { className: "text-[13px] text-mute " }, ps.description)
            ),
            React.createElement("div", { className: "flex items-center gap-2" },
              React.createElement(Select, { value: ps.preference, onChange: (e) => handlePreferenceChange(ps.providerId, e.target.value), className: "min-w-[170px] text-[13px]", "aria-label": "Preference for " + ps.label },
                React.createElement("option", { value: "hosted" }, "Use Nexus hosted default"),
                React.createElement("option", { value: "user" }, "Use my key")
              ),
              ps.signUpUrl ? React.createElement("a", { href: ps.signUpUrl, target: "_blank", rel: "noopener noreferrer", className: "inline-flex h-11 w-11 items-center justify-center text-mute", "aria-label": "Sign up for " + ps.label },
                React.createElement(ExternalLink, { className: "h-4 w-4" })
              ) : null
            )
          ),
          React.createElement("div", { className: "mt-3 space-y-2" },
            isLocalProvider(ps.providerId) ? React.createElement(React.Fragment, null,
              React.createElement("div", { className: "flex items-center gap-2" },
                React.createElement("div", { className: "relative flex-1" },
                  React.createElement(Input, { type: showKeys[ps.providerId] ? 'text' : 'password', value: keys[ps.providerId], onChange: (e) => setKeys(prev => ({ ...prev, [ps.providerId]: e.target.value })), placeholder: "Enter " + ps.label + " API key", className: "pr-10 text-sm", "aria-label": ps.label + " API key" }),
                  React.createElement("button", { type: "button", onClick: () => setShowKeys(prev => ({ ...prev, [ps.providerId]: !prev[ps.providerId] })), className: "absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-mute hover:text-mute ", "aria-label": showKeys[ps.providerId] ? 'Hide API key' : 'Show API key' },
                    showKeys[ps.providerId] ? React.createElement(EyeOff, { className: "h-4 w-4" }) : React.createElement(Eye, { className: "h-4 w-4" })
                  )
                )
              ),
              React.createElement("div", { className: "flex flex-wrap items-center gap-2" },
                React.createElement(Button, { className: "rounded-full bg-action text-on-action hover:bg-action-strong text-[13px]", disabled: saving[ps.providerId] || !keys[ps.providerId].trim(), onClick: () => handleSaveLocal(ps.providerId) }, saving[ps.providerId] ? "Saving..." : "Save"),
                isLocalProvider(ps.providerId) && !!getLocalCredential(ps.providerId) ? React.createElement(Button, { variant: "outline", className: "rounded-full text-loss hover:text-loss hover:border-loss/30 text-[13px]", disabled: saving[ps.providerId], onClick: () => handleRemoveLocal(ps.providerId) }, React.createElement(Trash2, { className: "mr-1 h-3 w-3" }), " Remove") : null
              )
            ) : null,
            !isLocalProvider(ps.providerId) ? React.createElement(React.Fragment, null,
              React.createElement("p", { className: "text-[13px] text-mute " }, "AI keys are managed in the AI Provider card on the Pricing tab.")
            ) : null,
            React.createElement("div", { className: "flex items-center gap-1.5 pt-1" },
              ps.storageType === 'encrypted-server' ? React.createElement(React.Fragment, null, React.createElement(Shield, { className: "h-3 w-3 text-link " }), React.createElement("span", { className: "text-[13px] text-mute " }, "Encrypted on server")) :
                React.createElement(React.Fragment, null, React.createElement(HardDrive, { className: "h-3 w-3 text-warn " }), React.createElement("span", { className: "text-[13px] text-mute " }, "Stored on this device only"))
            )
          )
        ))
      ),
      React.createElement("div", { className: "rounded-control border border-line bg-page p-3 text-[13px] text-mute " },
        React.createElement("ul", { className: "space-y-1.5 list-disc list-inside" },
          React.createElement("li", null, "Keys stored on this device are saved in your browser's local storage and are not synced to the server."),
          React.createElement("li", null, "AI provider keys (Gemini, DeepSeek) are encrypted at rest on the server when saved through the AI Provider card."),
          React.createElement("li", null, "When a hosted default is available and you select 'Use Nexus hosted default', the app uses the server's shared API key."),
          React.createElement("li", null, "API keys are never displayed in full after saving and are never logged.")
        )
      )
    )
  )
);
}
