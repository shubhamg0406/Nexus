import React from 'react';
import { Wallet, Shield, ArrowRight, ExternalLink, BookOpen } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';
import type { FirebaseClientConfig } from '../store/workspaceOwnership';

interface SelfOwnedPlaceholderProps {
  firebaseConfig?: FirebaseClientConfig;
  onSwitchToHosted: () => void;
}

export function SelfOwnedPlaceholder({ firebaseConfig, onSwitchToHosted }: SelfOwnedPlaceholderProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-page px-4 py-12">
      <div className="w-full max-w-lg">
        <div className="text-center mb-8">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-soft">
            <Shield className="h-7 w-7 text-warn" />
          </div>
          <h1 className="text-2xl font-bold text-ink mb-2">Self-Owned Firebase &mdash; Draft Saved</h1>
          <p className="text-base text-mute">
            Your Firebase configuration has been saved as a draft. The self-owned data connection is not active yet.
          </p>
        </div>

        <Card className="shadow-sm mb-6">
          <CardContent className="pt-6 space-y-4">
            <div className="rounded-xl border border-warn/30 bg-warn-soft p-4">
              <p className="text-sm text-warn font-medium">
                Self-owned data connection is not active yet.
              </p>
              <p className="mt-2 text-sm text-warn">
                Your Nexus portfolio is currently using the hosted data layer. True self-owned Firebase routing requires additional server-side configuration that is not yet implemented in this build.
              </p>
            </div>

            {firebaseConfig && (
              <div className="rounded-xl border border-line bg-page p-4">
                <h3 className="text-sm font-semibold text-ink mb-3">Saved Draft Configuration</h3>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-mute">Project ID:</span>
                    <span className="font-mono text-ink">{firebaseConfig.projectId}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-mute">Auth Domain:</span>
                    <span className="font-mono text-ink">{firebaseConfig.authDomain}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-mute">Storage Bucket:</span>
                    <span className="font-mono text-ink">{firebaseConfig.storageBucket}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-line bg-soft p-4">
              <div className="flex items-start gap-3">
                <BookOpen className="h-5 w-5 text-link mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-link">
                    Next steps for self-owned setup
                  </p>
                  <p className="mt-1 text-sm text-link">
                    To fully activate self-owned data routing, you need to configure Firebase Admin credentials on the server. See the{' '}
                    <a href="/docs/development" className="underline font-medium">
                      setup documentation
                    </a>{' '}
                    for instructions.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-2">
              <Button
                onClick={onSwitchToHosted}
                className="w-full bg-action hover:bg-action-strong text-on-action"
              >
                Use Nexus Hosted Instead
                <ArrowRight className="h-4 w-4 ml-1.5" />
              </Button>
            </div>

            <p className="text-xs text-center text-mute">
              Switching to hosted clears your self-owned draft. Your saved data is not affected.
            </p>
          </CardContent>
        </Card>

        <div className="text-center">
          <a href="/docs" className="inline-flex items-center gap-1 text-sm text-mute hover:text-link">
            <ExternalLink className="h-3.5 w-3.5" />
            View all documentation
          </a>
        </div>
      </div>
    </div>
  );
}
