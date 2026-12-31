import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Globe, Wallet, X, Users, PieChart, Sliders, Link2, ClipboardCheck, Loader2, Save, LogOut } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Select } from './ui/select';
import {
  ALLOWED_COUNTRIES,
  COUNTRY_CURRENCY_MAP,
  COUNTRY_LABELS,
  CURRENCY_LABELS,
  getAssetClassesForCountry,
  getProvidersForSelections,
  getIntegrationsForSelections,
  PRICING_PROVIDERS,
  type OnboardingCountry,
  type AssetClassOption,
  type ProviderOption,
  type IntegrationOption,
} from '../lib/onboardingConfig';
import {
  getOnboardingState,
  saveOnboardingStep,
  completeOnboarding,
} from '../lib/onboardingApi';
import type {
  OnboardingDocument,
  OnboardingMember,
  OnboardingProviderSelection,
  OnboardingIntegrationSelection,
} from '../server/user/onboardingTypes';

const STEPS = [
  { id: 'basics', title: 'Portfolio basics', description: 'Set your reporting currency and the countries where you hold accounts' },
  { id: 'members', title: 'Household access', description: 'Invite the people who should access this workspace' },
  { id: 'review', title: 'Ready to add data', description: 'Review the baseline, then import, connect, or add holdings manually' },
];

interface WizardFormState {
  primaryCountry: string;
  primaryCurrency: string;
  secondaryCountry: string;
  secondaryCurrency: string;
  selectedAssetClasses: string[];
  providerSelections: OnboardingProviderSelection[];
  integrationSelections: OnboardingIntegrationSelection[];
  members: OnboardingMember[];
}

type WizardAction =
  | { type: 'SET_PRIMARY_COUNTRY'; value: string }
  | { type: 'SET_SECONDARY_COUNTRY'; value: string }
  | { type: 'TOGGLE_ASSET_CLASS'; value: string }
  | { type: 'TOGGLE_PROVIDER'; value: string }
  | { type: 'SET_PROVIDER_CONFIG'; providerId: string; config: Record<string, string> }
  | { type: 'TOGGLE_INTEGRATION'; value: string }
  | { type: 'ADD_MEMBER' }
  | { type: 'REMOVE_MEMBER'; index: number }
  | { type: 'SET_MEMBER_EMAIL'; index: number; email: string }
  | { type: 'SET_MEMBER_ROLE'; index: number; role: 'owner' | 'partner' }
  | { type: 'LOAD_SERVER_STATE'; state: WizardFormState; currentStep: number };

function wizardReducer(state: WizardFormState, action: WizardAction): WizardFormState {
  switch (action.type) {
    case 'SET_PRIMARY_COUNTRY': {
      const country = action.value;
      const currency = COUNTRY_CURRENCY_MAP[country as OnboardingCountry] || '';
      return {
        ...state,
        primaryCountry: country,
        primaryCurrency: currency,
        secondaryCountry: state.secondaryCountry === country ? '' : state.secondaryCountry,
        secondaryCurrency: state.secondaryCountry === country ? '' : state.secondaryCurrency,
        selectedAssetClasses: [],
        providerSelections: [],
        integrationSelections: [],
      };
    }
    case 'SET_SECONDARY_COUNTRY': {
      const country = action.value;
      const currency = country ? (COUNTRY_CURRENCY_MAP[country as OnboardingCountry] || '') : '';
      return {
        ...state,
        secondaryCountry: country,
        secondaryCurrency: currency,
        selectedAssetClasses: state.selectedAssetClasses.filter((id) => {
          if (!country) return true;
          const classes = getAssetClassesForCountry(country).map((c) => c.id);
          return !classes.includes(id);
        }),
      };
    }
    case 'TOGGLE_ASSET_CLASS': {
      const id = action.value;
      const has = state.selectedAssetClasses.includes(id);
      return {
        ...state,
        selectedAssetClasses: has
          ? state.selectedAssetClasses.filter((x) => x !== id)
          : [...state.selectedAssetClasses, id],
      };
    }
    case 'TOGGLE_PROVIDER': {
      const id = action.value;
      const has = state.providerSelections.find((p) => p.providerId === id);
      return {
        ...state,
        providerSelections: has
          ? state.providerSelections.filter((p) => p.providerId !== id)
          : [...state.providerSelections, { providerId: id, enabled: true }],
      };
    }
    case 'SET_PROVIDER_CONFIG': {
      return {
        ...state,
        providerSelections: state.providerSelections.map((p) =>
          p.providerId === action.providerId ? { ...p, config: action.config } : p,
        ),
      };
    }
    case 'TOGGLE_INTEGRATION': {
      const id = action.value;
      const has = state.integrationSelections.find((i) => i.integrationId === id);
      return {
        ...state,
        integrationSelections: has
          ? state.integrationSelections.filter((i) => i.integrationId !== id)
          : [...state.integrationSelections, { integrationId: id, enabled: true }],
      };
    }
    case 'ADD_MEMBER':
      return {
        ...state,
        members: [...state.members, { email: '', role: 'partner' }],
      };
    case 'REMOVE_MEMBER':
      return {
        ...state,
        members: state.members.filter((_, i) => i !== action.index),
      };
    case 'SET_MEMBER_EMAIL':
      return {
        ...state,
        members: state.members.map((m, i) =>
          i === action.index ? { ...m, email: action.email } : m,
        ),
      };
    case 'SET_MEMBER_ROLE':
      return {
        ...state,
        members: state.members.map((m, i) =>
          i === action.index ? { ...m, role: action.role } : m,
        ),
      };
    case 'LOAD_SERVER_STATE':
      return action.state;
    default:
      return state;
  }
}

const INITIAL_FORM: WizardFormState = {
  primaryCountry: '',
  primaryCurrency: '',
  secondaryCountry: '',
  secondaryCurrency: '',
  selectedAssetClasses: [],
  providerSelections: [],
  integrationSelections: [],
  members: [],
};

function getCountriesWithout(country: string): string[] {
  return ALLOWED_COUNTRIES.filter((c) => c !== country);
}

interface OnboardingWizardProps {
  onComplete: () => void;
  onLogout?: () => void;
}

export function OnboardingWizard({ onComplete, onLogout }: OnboardingWizardProps) {
  const [currentStep, setCurrentStep] = useState(0);
  const [form, dispatch] = useReducer(wizardReducer, INITIAL_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [memberErrors, setMemberErrors] = useState<Record<number, string>>({});
  const initialLoadDone = useRef(false);

  useEffect(() => {
    if (initialLoadDone.current) return;
    initialLoadDone.current = true;
    setLoading(true);
    void getOnboardingState()
      .then((state) => {
        if (state) {
          const serverForm: WizardFormState = {
            primaryCountry: state.primaryCountry || '',
            primaryCurrency: state.primaryCurrency || '',
            secondaryCountry: state.secondaryCountry || '',
            secondaryCurrency: state.secondaryCurrency || '',
            selectedAssetClasses: state.selectedAssetClasses || [],
            providerSelections: state.providerSelections || [],
            integrationSelections: state.integrationSelections || [],
            members: state.members || [],
          };
          dispatch({ type: 'LOAD_SERVER_STATE', state: serverForm, currentStep: state.currentStep });
          setCurrentStep(Math.min(state.currentStep, STEPS.length - 1));
        }
      })
      .catch((err) => {
        setServerError(err instanceof Error ? err.message : 'Failed to load onboarding state');
      })
      .finally(() => setLoading(false));
  }, []);

  const totalSteps = STEPS.length;
  const isFirstStep = currentStep === 0;
  const isLastStep = currentStep === totalSteps - 1;
  const progressPercent = Math.round(((currentStep + 1) / totalSteps) * 100);

  const allCountries = useMemo(() => {
    const countries = [...ALLOWED_COUNTRIES];
    if (form.primaryCountry) {
      return getCountriesWithout(form.primaryCountry);
    }
    return countries;
  }, [form.primaryCountry]);

  const relevantAssetClasses = useMemo(() => {
    const classes: AssetClassOption[] = [];
    if (form.primaryCountry) {
      classes.push(...getAssetClassesForCountry(form.primaryCountry));
    }
    if (form.secondaryCountry) {
      classes.push(...getAssetClassesForCountry(form.secondaryCountry));
    }
    return classes;
  }, [form.primaryCountry, form.secondaryCountry]);

  const relevantProviders = useMemo(() => {
    const countries = [form.primaryCountry, form.secondaryCountry].filter(Boolean);
    return getProvidersForSelections(countries, form.selectedAssetClasses);
  }, [form.primaryCountry, form.secondaryCountry, form.selectedAssetClasses]);

  const relevantIntegrations = useMemo(() => {
    const countries = [form.primaryCountry, form.secondaryCountry].filter(Boolean);
    return getIntegrationsForSelections(countries, form.selectedAssetClasses);
  }, [form.primaryCountry, form.secondaryCountry, form.selectedAssetClasses]);

  const stepErrors = useMemo(() => {
    const errors: string[] = [];

    if (!form.primaryCountry) errors.push('Please select a primary country.');
    if (!form.primaryCurrency) errors.push('Primary currency is required.');

    return errors;
  }, [form.primaryCountry, form.primaryCurrency]);

  const hasStepError = useMemo(() => {
    switch (currentStep) {
      case 0:
        return !form.primaryCountry;
      case 1:
        return form.members.some((m) => !isValidEmail(m.email));
      default:
        return false;
    }
  }, [currentStep, form.primaryCountry, form.selectedAssetClasses, form.members]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setServerError(null);
    try {
      await saveOnboardingStep({
        currentStep,
        primaryCountry: form.primaryCountry || undefined,
        primaryCurrency: form.primaryCurrency || undefined,
        secondaryCountry: form.secondaryCountry || undefined,
        secondaryCurrency: form.secondaryCurrency || undefined,
        selectedAssetClasses: form.selectedAssetClasses,
        providerSelections: form.providerSelections,
        integrationSelections: form.integrationSelections,
        members: form.members,
      });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }, [currentStep, form]);

  const handleNext = useCallback(async () => {
    if (currentStep === 1) {
      const errors: Record<number, string> = {};
      form.members.forEach((m, i) => {
        if (!isValidEmail(m.email)) errors[i] = 'Invalid email address.';
      });
      setMemberErrors(errors);
      if (Object.keys(errors).length > 0) return;
    }

    await handleSave();
    if (!serverError) {
      setCurrentStep((s) => Math.min(s + 1, totalSteps - 1));
    }
  }, [currentStep, form, handleSave, serverError, totalSteps]);

  const handlePrev = useCallback(() => {
    setCurrentStep((s) => Math.max(s - 1, 0));
  }, []);

  const handleFinish = useCallback(async () => {
    setCompleting(true);
    setServerError(null);
    try {
      await handleSave();
      await completeOnboarding();
      onComplete();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Failed to complete onboarding');
    } finally {
      setCompleting(false);
    }
  }, [handleSave, onComplete]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page">
        <div className="text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-link" />
          <p className="mt-4 text-sm text-mute">Loading your setup...</p>
        </div>
      </div>
    );
  }

  if (serverError && !form.primaryCountry && currentStep === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page px-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Unable to load setup</CardTitle>
            <CardDescription>{serverError}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => window.location.reload()}>
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-page">
      <header className="bg-card border-b border-line sticky top-0 z-10">
        <div className="container mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-action rounded-lg flex items-center justify-center">
              <Wallet className="h-4 w-4 text-on-action" />
            </div>
            <span className="font-bold text-sm text-ink">Nexus Portfolio Setup</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-mute">{currentStep + 1} of {totalSteps}</span>
            {onLogout && (
              <Button variant="ghost" size="icon" onClick={onLogout} className="h-8 w-8" title="Sign out">
                <LogOut className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        <div className="h-1 bg-track">
          <div className="h-1 bg-action transition-all duration-500" style={{ width: `${progressPercent}%` }} />
        </div>
      </header>

      <div className="container mx-auto px-4 py-8 max-w-2xl">
        <div className="mb-8">
          <div className="flex items-center gap-2 mb-1">
            {STEPS.map((step, i) => (
              <React.Fragment key={step.id}>
                <div className={`flex items-center justify-center w-8 h-8 rounded-full text-xs font-medium transition-colors shrink-0 ${
                  i < currentStep
                    ? 'bg-action text-on-action'
                    : i === currentStep
                    ? 'bg-soft text-link border-2 border-action'
                    : 'bg-track text-mute '
                }`}>
                  {i < currentStep ? <Check className="h-4 w-4" /> : i + 1}
                </div>
                {i < totalSteps - 1 && (
                  <div className={`h-0.5 flex-1 ${i < currentStep ? 'bg-action' : 'bg-track '}`} />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-xl">{STEPS[currentStep].title}</CardTitle>
            <CardDescription>{STEPS[currentStep].description}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {currentStep === 0 && (
              <div className="space-y-8">
                {renderPrimaryCountryStep(form, dispatch)}
                <div className="border-t border-line pt-6">{renderSecondaryCountryStep(form, dispatch, allCountries)}</div>
              </div>
            )}
            {currentStep === 1 && renderMembersStep(form, dispatch, memberErrors)}
            {currentStep === 2 && renderReviewStep(form)}

            {serverError && (
              <p className="text-sm text-loss bg-loss-soft rounded-lg p-3">
                {serverError}
              </p>
            )}
          </CardContent>
        </Card>

        <div className="flex items-center justify-between mt-6">
          <div className="flex items-center gap-2">
            {!isFirstStep && (
              <Button variant="outline" onClick={handlePrev}>
                <ChevronLeft className="h-4 w-4 mr-1" />
                Back
              </Button>
            )}
            {currentStep === 1 && (
              <Button variant="ghost" size="sm" onClick={handleNext} className="text-mute">
                Skip
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSave}
              disabled={saving}
              className="text-mute"
            >
              {saving ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Save className="h-3 w-3 mr-1" />}
              Save
            </Button>
            {!isLastStep ? (
              <Button onClick={handleNext} disabled={hasStepError || saving}>
                Next
                <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            ) : (
              <Button
                onClick={handleFinish}
                disabled={completing}
                className="bg-action hover:bg-action-strong text-on-action"
              >
                {completing ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-1" />
                ) : (
                  <ClipboardCheck className="h-4 w-4 mr-1" />
                )}
                Finish Setup
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function renderPrimaryCountryStep(
  form: WizardFormState,
  dispatch: React.Dispatch<WizardAction>,
) {
  return (
    <div className="space-y-6">
      <div>
        <label className="block text-sm font-medium text-ink mb-2">
          Primary reporting country
        </label>
        <Select
          value={form.primaryCountry}
          onChange={(e) => dispatch({ type: 'SET_PRIMARY_COUNTRY', value: e.target.value })}
          aria-label="Primary country"
        >
          <option value="">Select a country</option>
          {ALLOWED_COUNTRIES.map((c) => (
            <option key={c} value={c}>{COUNTRY_LABELS[c]}</option>
          ))}
        </Select>
      </div>

      {form.primaryCountry && (
        <div className="rounded-lg border border-line bg-soft p-4">
          <div className="flex items-center gap-3">
            <Globe className="h-5 w-5 text-link shrink-0" />
            <div>
              <p className="text-sm font-medium text-link">
                {COUNTRY_LABELS[form.primaryCountry as OnboardingCountry]}
              </p>
              <p className="text-xs text-link mt-0.5">
                Currency auto-set: {CURRENCY_LABELS[form.primaryCurrency as keyof typeof CURRENCY_LABELS] || form.primaryCurrency}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-line p-4 bg-page">
        <p className="text-sm text-mute">
          Nexus will use this currency for household totals. Every holding still keeps its native currency.
        </p>
      </div>
    </div>
  );
}

function renderSecondaryCountryStep(
  form: WizardFormState,
  dispatch: React.Dispatch<WizardAction>,
  availableCountries: string[],
) {
  return (
    <div className="space-y-6">
      <div>
        <label className="block text-sm font-medium text-ink mb-2">
          Do you hold accounts in another country? (optional)
        </label>
        <Select
          value={form.secondaryCountry}
          onChange={(e) => dispatch({ type: 'SET_SECONDARY_COUNTRY', value: e.target.value })}
          aria-label="Secondary country"
        >
          <option value="">None (skip)</option>
          {availableCountries.map((c) => (
            <option key={c} value={c}>{COUNTRY_LABELS[c as OnboardingCountry]}</option>
          ))}
        </Select>
        <p className="mt-1 text-xs text-mute">
          Secondary country cannot be the same as your primary country.
        </p>
      </div>

      {form.secondaryCountry && (
        <div className="rounded-lg border border-line bg-soft p-4">
          <div className="flex items-center gap-3">
            <Globe className="h-5 w-5 text-link shrink-0" />
            <div>
              <p className="text-sm font-medium text-link">
                {COUNTRY_LABELS[form.secondaryCountry as OnboardingCountry]}
              </p>
              <p className="text-xs text-link mt-0.5">
                Currency auto-set: {CURRENCY_LABELS[form.secondaryCurrency as keyof typeof CURRENCY_LABELS] || form.secondaryCurrency}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-line p-4 bg-page">
        <p className="text-sm text-mute">
          This helps Nexus recognize account jurisdictions during import. It does not change the reporting currency.
        </p>
      </div>
    </div>
  );
}

function renderAssetClassesStep(
  form: WizardFormState,
  dispatch: React.Dispatch<WizardAction>,
  assetClasses: AssetClassOption[],
) {
  const countries = [form.primaryCountry, form.secondaryCountry].filter(Boolean);
  const grouped = countries.reduce<Record<string, AssetClassOption[]>>((acc, country) => {
    acc[country] = getAssetClassesForCountry(country);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      {Object.entries(grouped).map(([country, classes]) => (
        <div key={country}>
          <h4 className="text-sm font-semibold text-ink mb-3 flex items-center gap-2">
            <Globe className="h-4 w-4" />
            {COUNTRY_LABELS[country as OnboardingCountry]}
          </h4>
          <div className="space-y-2">
            {classes.map((ac) => (
              <label
                key={ac.id}
                className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                  form.selectedAssetClasses.includes(ac.id)
                    ? 'border-action bg-soft'
                    : 'border-line hover:border-field '
                }`}
              >
                <input
                  type="checkbox"
                  checked={form.selectedAssetClasses.includes(ac.id)}
                  onChange={() => dispatch({ type: 'TOGGLE_ASSET_CLASS', value: ac.id })}
                  className="mt-0.5 h-4 w-4 rounded border-field text-link focus:ring-action"
                />
                <div>
                  <p className="text-sm font-medium text-ink">{ac.name}</p>
                  <p className="text-xs text-mute">{ac.description}</p>
                </div>
              </label>
            ))}
          </div>
        </div>
      ))}

      {assetClasses.length === 0 && (
        <p className="text-sm text-mute text-center py-8">
          Select at least one country to see available asset classes.
        </p>
      )}
    </div>
  );
}

function renderProvidersStep(
  form: WizardFormState,
  dispatch: React.Dispatch<WizardAction>,
  providers: ProviderOption[],
) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-mute">
        Based on your selections, we recommend these pricing providers. Enable the ones you want to use.
      </p>

      {providers.length === 0 && (
        <p className="text-sm text-mute text-center py-8 bg-page rounded-lg">
          No specific provider recommendations for your current selections. You can configure providers later in Settings.
        </p>
      )}

      {providers.map((provider) => {
        const selected = form.providerSelections.find((p) => p.providerId === provider.id);
        return (
          <div key={provider.id} className={`rounded-lg border p-4 transition-colors ${
            selected ? 'border-action bg-soft' : 'border-line '
          }`}>
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!selected}
                onChange={() => dispatch({ type: 'TOGGLE_PROVIDER', value: provider.id })}
                className="mt-0.5 h-4 w-4 rounded border-field text-link focus:ring-action"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-ink">{provider.name}</p>
                  {provider.isRecommended && (
                    <span className="text-[10px] font-medium text-link bg-soft px-1.5 py-0.5 rounded">
                      Recommended
                    </span>
                  )}
                </div>
                <p className="text-xs text-mute mt-1">{provider.description}</p>
              </div>
            </label>
          </div>
        );
      })}

      <div className="rounded-lg border border-line p-4 bg-page">
        <p className="text-sm text-mute">
          You can always configure or change pricing providers later in Settings.
        </p>
      </div>
    </div>
  );
}

function renderIntegrationsStep(
  form: WizardFormState,
  dispatch: React.Dispatch<WizardAction>,
  integrations: IntegrationOption[],
) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-mute">
        Based on your selections, these integrations are available. Enable the ones you want to set up.
      </p>

      {integrations.length === 0 && (
        <p className="text-sm text-mute text-center py-8 bg-page rounded-lg">
          No specific integrations for your current selections. You can configure integrations later.
        </p>
      )}

      {integrations.map((integration) => {
        const selected = form.integrationSelections.find((i) => i.integrationId === integration.id);
        return (
          <div key={integration.id} className={`rounded-lg border p-4 transition-colors ${
            selected ? 'border-action bg-soft' : 'border-line '
          }`}>
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!selected}
                onChange={() => dispatch({ type: 'TOGGLE_INTEGRATION', value: integration.id })}
                className="mt-0.5 h-4 w-4 rounded border-field text-link focus:ring-action"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-ink">{integration.name}</p>
                  <span className="text-[10px] font-medium text-mute bg-track px-1.5 py-0.5 rounded">
                    {integration.providerType}
                  </span>
                </div>
                <p className="text-xs text-mute mt-1">{integration.description}</p>
              </div>
            </label>
          </div>
        );
      })}

      <div className="rounded-lg border border-line p-4 bg-page">
        <p className="text-sm text-mute">
          Integrations can be configured later in Settings &gt; Integrations.
        </p>
      </div>
    </div>
  );
}

function renderMembersStep(
  form: WizardFormState,
  dispatch: React.Dispatch<WizardAction>,
  memberErrors: Record<number, string>,
) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-mute">
        Add family members to share this portfolio. They will be able to view and manage assets based on their role.
      </p>

      {form.members.map((member, index) => (
        <div key={index} className="flex items-start gap-3">
          <div className="flex-1 space-y-2">
            <Input
              value={member.email}
              onChange={(e) => dispatch({ type: 'SET_MEMBER_EMAIL', index, email: e.target.value })}
              placeholder="member@example.com"
              aria-label={`Member ${index + 1} email`}
              className={memberErrors[index] ? 'border-loss' : ''}
            />
            {memberErrors[index] && (
              <p className="text-xs text-loss">{memberErrors[index]}</p>
            )}
          </div>
          <Select
            value={member.role}
            onChange={(e) => dispatch({ type: 'SET_MEMBER_ROLE', index, role: e.target.value as 'owner' | 'partner' })}
            aria-label={`Member ${index + 1} role`}
            className="w-28"
          >
            <option value="partner">Partner</option>
            <option value="owner">Owner</option>
          </Select>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => dispatch({ type: 'REMOVE_MEMBER', index })}
            className="h-10 w-10 shrink-0 text-mute hover:text-loss"
            aria-label={`Remove member ${index + 1}`}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}

      <Button variant="outline" size="sm" onClick={() => dispatch({ type: 'ADD_MEMBER' })}>
        <Users className="h-4 w-4 mr-1" />
        Add Member
      </Button>

      <div className="rounded-lg border border-line p-4 bg-page space-y-2">
        <p className="text-sm font-medium text-ink">Roles</p>
        <div className="space-y-1">
          <p className="text-xs text-mute">
            <strong>Owner:</strong> Full access to manage assets, settings, and members.
          </p>
          <p className="text-xs text-mute">
            <strong>Partner:</strong> Can view and manage assets but cannot modify settings or members.
          </p>
        </div>
      </div>
    </div>
  );
}

function renderReviewStep(form: WizardFormState) {
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-line bg-soft p-4">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-5 w-5 text-link" />
          <p className="text-sm font-medium text-link">
            Review your selections before finishing setup
          </p>
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-lg border border-line p-4">
          <h4 className="text-sm font-semibold text-ink mb-2">Countries & Currencies</h4>
          <div className="space-y-1 text-sm text-mute">
            <p>Primary: {form.primaryCountry ? `${COUNTRY_LABELS[form.primaryCountry as OnboardingCountry]} (${form.primaryCurrency})` : 'Not set'}</p>
            <p>Secondary: {form.secondaryCountry ? `${COUNTRY_LABELS[form.secondaryCountry as OnboardingCountry]} (${form.secondaryCurrency})` : 'None'}</p>
          </div>
        </div>

        <div className="rounded-lg border border-line p-4">
          <h4 className="text-sm font-semibold text-ink mb-2">Family Members ({form.members.length})</h4>
          {form.members.length === 0 ? (
            <p className="text-sm text-mute">No members added</p>
          ) : (
            <div className="space-y-1">
              {form.members.map((m, i) => (
                <p key={i} className="text-sm text-mute">
                  {m.email} — {m.role}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-line bg-page p-4">
        <h4 className="text-sm font-semibold text-ink">Next: bring in your holdings</h4>
        <p className="mt-1 text-sm text-mute">After setup, choose Add data to import a statement, connect a supported service, or enter a holding manually. Nexus will classify holdings and detect accounts for your review.</p>
      </div>

      <div className="rounded-lg border border-warn/30 bg-warn-soft p-4">
        <p className="text-sm text-warn">
          You can change all of these settings later from the Settings page.
        </p>
      </div>
    </div>
  );
}
