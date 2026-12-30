import React, { useEffect, useState, useCallback } from 'react';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Select } from './ui/select';
import { Key, CheckCircle, AlertCircle, Loader2, Trash2, Eye, EyeOff, RefreshCw, Info } from 'lucide-react';
import {
  type AiProvider,
  type AiCredentialsResponse,
  getAiCredentials,
  saveAiCredentials,
  deleteAiCredentials,
  testAiCredentials,
} from '../lib/aiCredentialsApi';
import type { SetupStatusResponse } from '../lib/setupStatusApi';

const PROVIDER_LABELS: Record<AiProvider, string> = {
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

const PROVIDER_MODELS: Record<AiProvider, { label: string; value: string }[]> = {
  gemini: [
    { label: 'Gemini 3.5 Flash Lite (fast, cost-effective)', value: 'gemini-3.5-flash-lite' },
    { label: 'Gemini 3.8 Flash (best accuracy)', value: 'gemini-3.8-flash' },
  ],
  deepseek: [
    { label: 'DeepSeek Flash (general purpose, reads images)', value: 'deepseek-flash' },
    { label: 'DeepSeek V4 Pro (best accuracy, text-only)', value: 'deepseek-v4-pro' },
  ],
  openai: [
    { label: 'GPT-6 Luna', value: 'gpt-6-luna' },
  ],
  anthropic: [
    { label: 'Claude Haiku 5.5 (fast, cost-effective)', value: 'claude-haiku-5-5' },
    { label: 'Claude Sonnet 5.6 (best accuracy)', value: 'claude-sonnet-5-6' },
  ],
};

const DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  deepseek: 'deepseek-flash',
  openai: 'gpt-6-luna',
  anthropic: 'claude-haiku-5-5',
};

type StatusType = 'success' | 'error' | 'info' | null;

export function AiSettingsCard() {
  const [savedConfig, setSavedConfig] = useState<AiCredentialsResponse | null>(null);
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [model, setModel] = useState(DEFAULT_MODEL.gemini);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ type: StatusType; message: string }>({ type: null, message: '' });
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getAiCredentials()
      .then((creds) => {
        if (cancelled) return;
        setSavedConfig(creds);
        if (creds.provider) {
          setProvider(creds.provider);
          setModel(creds.model || DEFAULT_MODEL[creds.provider]);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setSavedConfig(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const keyTrimmed = apiKey.trim();
    if (!savedConfig?.provider) {
      setHasChanges(keyTrimmed.length > 0);
    } else {
      setHasChanges(
        keyTrimmed.length > 0 ||
        provider !== savedConfig.provider ||
        model !== savedConfig.model,
      );
    }
  }, [provider, model, apiKey, savedConfig]);

  const handleProviderChange = useCallback((value: string) => {
    const p = value as AiProvider;
    setProvider(p);
    setModel(DEFAULT_MODEL[p]);
  }, []);

  const handleSave = useCallback(async () => {
    const trimmedKey = apiKey.trim();
    if (!trimmedKey && !savedConfig?.provider) {
      setStatus({ type: 'error', message: 'Enter an API key first.' });
      return;
    }

    setSaving(true);
    setStatus({ type: null, message: '' });
    try {
      const result = await saveAiCredentials({
        provider,
        model,
        apiKey: trimmedKey || 'placeholder',
      });
      setSavedConfig(result);
      setApiKey('');
      setShowKey(false);
      setStatus({ type: 'success', message: `AI configuration saved. Using ${PROVIDER_LABELS[provider]} (${model}).` });
    } catch (error) {
      setStatus({ type: 'error', message: error instanceof Error ? error.message : 'Failed to save AI configuration.' });
    } finally {
      setSaving(false);
    }
  }, [provider, model, apiKey, savedConfig]);

  const handleRemove = useCallback(async () => {
    setSaving(true);
    setStatus({ type: null, message: '' });
    try {
      await deleteAiCredentials();
      setSavedConfig(await getAiCredentials().catch(() => null));
      setApiKey('');
      setShowKey(false);
      setProvider('gemini');
      setModel(DEFAULT_MODEL.gemini);
      setStatus({ type: 'info', message: 'AI configuration cleared. Falling back to server default key if configured.' });
    } catch (error) {
      setStatus({ type: 'error', message: error instanceof Error ? error.message : 'Failed to remove AI configuration.' });
    } finally {
      setSaving(false);
    }
  }, []);

  const handleTest = useCallback(async () => {
    setTesting(true);
    setStatus({ type: null, message: '' });
    try {
      const result = await testAiCredentials();
      if (result.success) {
        setStatus({ type: 'success', message: result.message || 'Connection successful.' });
      } else {
        setStatus({ type: 'error', message: result.error || 'Connection test failed.' });
      }
    } catch (error) {
      setStatus({ type: 'error', message: error instanceof Error ? error.message : 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  }, []);

  const [setupStatus, setSetupStatus] = useState<SetupStatusResponse | null>(null);

  useEffect(() => {
    void import('../lib/setupStatusApi').then(({ fetchSetupStatus }) =>
      fetchSetupStatus().then(setSetupStatus).catch(() => {})
    );
  }, []);

  const isDirty = hasChanges;
  const hasSavedKey = Boolean(savedConfig?.provider && savedConfig?.apiKeyLast4);
  const source = savedConfig?.source;

  return (
    <Card className="border-none shadow-sm rounded-2xl">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Key className="h-5 w-5 text-slate-700 dark:text-slate-300" />
          <CardTitle>AI Provider & API Key</CardTitle>
        </div>
        <CardDescription>
          Configure which AI provider the app uses for portfolio Q&A and screenshot OCR.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
          </div>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  AI Provider
                </label>
                <Select value={provider} onChange={(e) => handleProviderChange(e.target.value)}>
                  {(Object.keys(PROVIDER_MODELS) as AiProvider[]).map((p) => (
                    <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Model
                </label>
                <Select value={model} onChange={(e) => setModel(e.target.value)}>
                  {(PROVIDER_MODELS[provider] || []).map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                API Key
              </label>
              <div className="relative">
                <Input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    hasSavedKey
                      ? `${'•'.repeat(20)}${savedConfig!.apiKeyLast4}`
                      : `Enter your ${PROVIDER_LABELS[provider]} API key`
                  }
                  className="pr-10 font-mono text-sm"
                  aria-label="AI API Key"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {hasSavedKey && !apiKey && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Key ending in <span className="font-mono">{savedConfig!.apiKeyLast4}</span> is saved. Enter a new key to replace it.
                </p>
              )}
            </div>

            {source === 'server-default' && !hasSavedKey && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300">
                <div className="flex items-center gap-2 mb-1">
                  <Info className="h-4 w-4 shrink-0" />
                  <span className="font-medium">Using server default key</span>
                </div>
                <p>Nexus/server default key is configured. A shared usage cap may apply.</p>
                {savedConfig?.defaultUsageCap && (
                  <p className="mt-1">Monthly cap: {savedConfig.defaultUsageCap}</p>
                )}
              </div>
            )}

            {source === 'none' && !hasSavedKey && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <div className="flex items-center gap-2 mb-1">
                  <Info className="h-4 w-4 shrink-0" />
                  <span className="font-medium">{savedConfig?.serverKeyRestricted ? 'You cannot use the shared AI key' : 'No API key configured'}</span>
                </div>
                <p>{savedConfig?.serverKeyRestricted
                  ? 'The shared AI key is limited to approved people, and your email is not on the list. Add your own key above, or ask whoever runs this Nexus to add you.'
                  : 'Add your own API key above, or configure a server default key via environment variables to enable all AI features.'}</p>
              </div>
            )}

            {setupStatus?.mode !== 'hosted' && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300">
                <div className="flex items-center gap-2 mb-1">
                  <Info className="h-4 w-4 shrink-0" />
                  <span className="font-medium">Recommended: Gemini (Free Tier)</span>
                </div>
                <p>Gemini 2.5 Flash offers the best free tier for portfolio Q&amp;A and OCR. Get a key at Google AI Studio. DeepSeek is a paid alternative if you prefer their models.</p>
              </div>
            )}

            {setupStatus?.mode === 'hosted' && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300">
                <div className="flex items-center gap-2 mb-1">
                  <Info className="h-4 w-4 shrink-0" />
                  <span className="font-medium">Hosted AI options</span>
                </div>
                <p>Nexus Hosted provides a shared default key with a usage cap. For full control, bring your own Gemini or DeepSeek API key — encrypted at rest per user.</p>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500">
              <div className="flex items-center gap-2 mb-1">
                <Info className="h-4 w-4 shrink-0" />
                <span className="font-medium">Hosted AI billing</span>
              </div>
              <p>Charging AI usage to your Nexus Hosted subscription is in development. For now, bring your own API key or use the server default key if configured.</p>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your key — used for your AI requests, encrypted at rest, never shown again after save.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]"
                disabled={saving || testing || (!isDirty && !apiKey.trim())}
                onClick={handleSave}
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save Configuration'
                )}
              </Button>

              {hasSavedKey && (
                <Button
                  variant="outline"
                  className="rounded-full"
                  disabled={saving || testing}
                  onClick={handleTest}
                >
                  {testing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-2 h-4 w-4" />
                  )}
                  Test Connection
                </Button>
              )}

              {hasSavedKey && (
                <Button
                  variant="outline"
                  className="rounded-full text-red-600 hover:text-red-700 hover:border-red-300 dark:text-red-400 dark:hover:border-red-800"
                  disabled={saving || testing}
                  onClick={handleRemove}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remove Key
                </Button>
              )}
            </div>

            {status.type && (
              <div className={`rounded-xl border px-3 py-2 text-sm ${
                status.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-200'
                  : status.type === 'error'
                    ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/20 dark:text-rose-300'
                    : 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300'
              }`}>
                <div className="flex items-center gap-2">
                  {status.type === 'success' && <CheckCircle className="h-4 w-4 shrink-0" />}
                  {status.type === 'error' && <AlertCircle className="h-4 w-4 shrink-0" />}
                  <span>{status.message}</span>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <ul className="space-y-1.5 list-disc list-inside">
                <li><strong>Your own key (BYOK):</strong> You pay the provider directly. Full control over which model and provider you use.</li>
                <li><strong>Nexus default key:</strong> Convenience fallback provided by the server. Limited/experimental — shared usage cap may apply.</li>
                <li>The API key is encrypted at rest and never exposed to the client after save.</li>
                <li>Portfolio Q&amp;A uses the selected provider for all responses.</li>
                <li>Screenshot import uses the selected provider for OCR extraction. For reliable OCR, Gemini is recommended.</li>
              </ul>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
