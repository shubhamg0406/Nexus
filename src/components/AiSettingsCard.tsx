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
      setStatus({ type: 'error', message: 'Enter a key first.' });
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
      setStatus({ type: 'success', message: `Saved. Using ${PROVIDER_LABELS[provider]} (${model}).` });
    } catch (error) {
      setStatus({ type: 'error', message: error instanceof Error ? error.message : 'Failed to save the key.' });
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
      setStatus({ type: 'info', message: 'Your key is removed.' });
    } catch (error) {
      setStatus({ type: 'error', message: error instanceof Error ? error.message : 'Failed to remove the key.' });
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

  const isDirty = hasChanges;
  const hasSavedKey = Boolean(savedConfig?.provider && savedConfig?.apiKeyLast4);
  const source = savedConfig?.source;

  return (
    <Card className="rounded-control">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Key className="h-5 w-5 text-ink" />
          <CardTitle>AI service and key</CardTitle>
        </div>
        <CardDescription>
          Nexus sends your screenshots to this service, which reads the holdings in them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-mute" />
          </div>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium text-ink">
                  AI service
                </label>
                <Select value={provider} onChange={(e) => handleProviderChange(e.target.value)}>
                  {(Object.keys(PROVIDER_MODELS) as AiProvider[]).map((p) => (
                    <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-ink">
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
              <label className="text-sm font-medium text-ink">
                Key
              </label>
              <div className="relative">
                <Input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    hasSavedKey
                      ? `${'•'.repeat(20)}${savedConfig!.apiKeyLast4}`
                      : `Your ${PROVIDER_LABELS[provider]} key`
                  }
                  className="pr-10 text-sm"
                  aria-label="AI API Key"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-mute hover:text-mute"
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {hasSavedKey && !apiKey && (
                <p className="text-[13px] text-mute">
                  Key ending in <span className="">{savedConfig!.apiKeyLast4}</span> is saved. Enter a new key to replace it.
                </p>
              )}
            </div>

            {source === 'server-default' && !hasSavedKey && (
              <div className="rounded-control border border-line bg-soft p-3 text-[13px] text-link">
                <div className="flex items-center gap-2 mb-1">
                  <Info className="h-4 w-4 shrink-0" />
                  <span className="font-medium">You are using the shared key of this Nexus</span>
                </div>
                <p>It may stop for the month when it has been used a lot.</p>
                {savedConfig?.defaultUsageCap && (
                  <p className="mt-1">Monthly limit: {savedConfig.defaultUsageCap}</p>
                )}
              </div>
            )}

            {source === 'none' && !hasSavedKey && (
              <div className="rounded-control border border-line bg-page p-3 text-[13px] text-mute">
                <div className="flex items-center gap-2 mb-1">
                  <Info className="h-4 w-4 shrink-0" />
                  <span className="font-medium">{savedConfig?.serverKeyRestricted ? 'You cannot use the shared AI key' : 'No key yet'}</span>
                </div>
                <p>{savedConfig?.serverKeyRestricted
                  ? 'The shared AI key is limited to approved people, and your email is not on the list. Add your own key above, or ask whoever runs this Nexus to add you.'
                  : 'Add your own key above to read screenshots.'}</p>
              </div>
            )}

            <p className="text-[13px] text-mute">
              Your key is saved encrypted, only for you, and never shown again. The service bills you directly; Google Gemini has a free plan.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                className="rounded-full bg-action text-on-action hover:bg-action-strong"
                disabled={saving || testing || (!isDirty && !apiKey.trim())}
                onClick={handleSave}
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save'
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
                  Test it
                </Button>
              )}

              {hasSavedKey && (
                <Button
                  variant="outline"
                  className="rounded-full text-loss hover:text-loss hover:border-loss/30"
                  disabled={saving || testing}
                  onClick={handleRemove}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remove the key
                </Button>
              )}
            </div>

            {status.type && (
              <div className={`rounded-control border px-3 py-2 text-sm ${
                status.type === 'success'
                  ? 'border-line bg-soft text-link '
                  : status.type === 'error'
                    ? 'border-loss/30 bg-loss-soft text-loss '
                    : 'border-line bg-soft text-link '
              }`}>
                <div className="flex items-center gap-2">
                  {status.type === 'success' && <CheckCircle className="h-4 w-4 shrink-0" />}
                  {status.type === 'error' && <AlertCircle className="h-4 w-4 shrink-0" />}
                  <span>{status.message}</span>
                </div>
              </div>
            )}

          </>
        )}
      </CardContent>
    </Card>
  );
}
