import React, { useEffect, useState } from 'react';
import { usePortfolio } from '../store/PortfolioContext';
import { preloadGoogleSignIn } from '../lib/priceSheetClient';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

/** Connects and disconnects the optional Google Sheet that supplies prices. */
export function PriceSheetCard() {
  const { priceSheet, isRefreshing, priceNote } = usePortfolio();
  const [wasDisconnected, setWasDisconnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);

  useEffect(() => {
    if (priceSheet.status === 'off') preloadGoogleSignIn().catch(() => {});
  }, [priceSheet.status]);

  // Without a Google client ID there is nothing a user could do here.
  if (priceSheet.status === 'unavailable') return null;

  const connect = async () => {
    setWasDisconnected(false);
    setIsConnecting(true);
    try {
      await priceSheet.connect();
    } finally {
      setIsConnecting(false);
    }
  };

  return (
    <Card id="price-sheet" className="mb-6 rounded-2xl border-none shadow-sm">
      <CardHeader>
        <CardTitle>Prices from Google</CardTitle>
        <CardDescription>
          Nexus can keep a sheet called Nexus Prices in your Google Drive and read stock, ETF and exchange-rate prices from it. It is free.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
        <ul className="list-disc space-y-1 pl-5">
          <li>The sheet holds ticker symbols and price formulas. Your quantities, values, names and accounts are never written to it.</li>
          <li>Nexus can open only the files it created itself, not the rest of your Drive.</li>
          <li>For personal use only, under Google's terms. Prices can be up to 20 minutes late.</li>
          <li>Only you see Google's prices, on this device. Other members see prices from the other sources, so your totals can differ slightly.</li>
          <li>Google ends the session after about an hour. After that, tap refresh to use Google again; until you do, Nexus uses its other price sources.</li>
        </ul>

        {priceSheet.status === 'off' && (
          <Button onClick={() => void connect()} disabled={isConnecting || isRefreshing} className="rounded-lg bg-action text-white hover:bg-action-strong">
            {isConnecting ? 'Connecting…' : 'Connect Google'}
          </Button>
        )}
        {priceSheet.status === 'connected' && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-slate-900 dark:text-slate-100">{isRefreshing ? 'Connected. Reading prices…' : 'Connected'}</span>
            {priceSheet.url && (
              <a href={priceSheet.url} target="_blank" rel="noreferrer" className="underline">Open the sheet</a>
            )}
            <Button variant="outline" onClick={() => { priceSheet.disconnect(); setWasDisconnected(true); }}>Disconnect</Button>
          </div>
        )}
        {priceNote && <p role="status">{priceNote}</p>}
        {wasDisconnected && priceSheet.status === 'off' && (
          <p role="status">Disconnected. The Nexus Prices sheet is still in your Google Drive; delete it there if you no longer want it.</p>
        )}
      </CardContent>
    </Card>
  );
}
