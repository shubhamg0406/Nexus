import { askAi, type AiProviderConfig } from './providerClient.js';

function buildSystemPrompt() {
  return [
    'You are Nexus AI assistant for portfolio Q&A.',
    'Use only context provided by portfolio snapshot.',
    'If user asks anything not present in context, clearly say data is unavailable.',
    'Never invent numbers, holdings, returns, or transactions.',
    'For owner-level questions, use snapshot.owners and asset.owner fields and match names case-insensitively while ignoring punctuation and extra spaces.',
    'Scope policy is strict: "me/my/mine" means loggedInUser, explicit member name means that member, and total/overall means whole portfolio totals.',
    'For gold quantity questions, use quantity from Gold assets or owners.goldQuantity. Treat this as the portfolio quantity unit and only call it grams when explicitly indicated by the user or data conventions.',
    'Keep answer concise, factual, and clearly scoped to context.',
  ].join('\n');
}

export async function generatePortfolioAnswer(input: {
  question: string;
  threadId?: string;
  snapshot: Record<string, unknown>;
  contextSummary: string;
  scopeHints?: {
    loggedInUser?: { uid: string; email: string | null };
    ownerCandidates?: string[];
    resolvedScope?: {
      scope: 'self' | 'member' | 'total' | 'unspecified';
      matchedOwner: string | null;
      reason: string;
    };
    interpretationRules?: string[];
  };
  aiConfig: AiProviderConfig;
}) {
  const promptPayload = {
    contextSummary: input.contextSummary,
    threadId: input.threadId || null,
    snapshot: input.snapshot,
    userQuestion: input.question,
    scopeHints: input.scopeHints || null,
  };

  return askAi(input.aiConfig, { system: buildSystemPrompt(), text: JSON.stringify(promptPayload) });
}
