import React from 'react';
import { Bot, Send, Settings } from 'lucide-react';
import { sendAiChat } from '../lib/aiChat';
import { isMissingAiKeyError } from '../lib/aiKeyError';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';

export function AiAssistantCard({ portfolioId }: { portfolioId: string | null }) {
  const [question, setQuestion] = React.useState('');
  const [answer, setAnswer] = React.useState<string | null>(null);
  const [contextSummary, setContextSummary] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const handleAsk = async () => {
    if (!portfolioId) {
      setError('No active portfolio selected. Select a portfolio and retry.');
      return;
    }
    const trimmed = question.trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setError(null);
    setAnswer(null);
    setContextSummary(null);
    try {
      const result = await sendAiChat({
        portfolioId,
        question: trimmed,
      });
      setAnswer(result.answer);
      setContextSummary(result.contextSummary);
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : 'Unable to get AI answer right now.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const isMissingKey = error ? isMissingAiKeyError(error) : false;

  return (
    <Card className="border-none shadow-sm rounded-2xl">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-ink" />
          <CardTitle>Nexus AI Assistant</CardTitle>
        </div>
        <CardDescription>Ask a portfolio question. Uses your signed-in Firebase identity and Nexus backend.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Ask: What changed most in my portfolio this month?"
            aria-label="Ask Nexus AI"
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void handleAsk();
              }
            }}
            disabled={loading || !portfolioId}
          />
          <Button
            onClick={() => void handleAsk()}
            disabled={loading || !question.trim() || !portfolioId}
            className="rounded-full bg-action text-on-action hover:bg-action-strong sm:w-auto"
          >
            <Send className="mr-2 h-4 w-4" />
            {loading ? 'Asking...' : 'Send'}
          </Button>
        </div>

        {error ? (
          <div className={`rounded-xl border px-3 py-2 text-sm ${
            isMissingKey
              ? 'border-warn/30 bg-warn-soft text-warn '
              : 'border-loss/30 bg-loss-soft text-loss '
          }`}>
            {isMissingKey ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span>{error}</span>
                <a
                  href="/?view=settings&section=price-providers"
                  className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-3 py-1.5 text-xs font-medium text-warn hover:bg-warn-soft"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Go to Settings
                </a>
              </div>
            ) : (
              error
            )}
          </div>
        ) : null}

        {answer ? (
          <div className="rounded-xl border border-line bg-page px-4 py-3 text-sm text-ink whitespace-pre-wrap">
            {answer}
          </div>
        ) : null}

        {contextSummary ? (
          <div className="text-xs text-mute">
            Context used: {contextSummary}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
