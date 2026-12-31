# Provider Guides

This guide gives practical setup notes for common Nexus providers. It does not replace the full env inventory. For complete capability and env status, see [Capability and Cost Posture](capability-cost-posture.md). For local, self-hosted, and hosted setup modes, see [Setup Modes](setup-modes.md).

## Firebase

Firebase powers sign-in and user data access.

Use Firebase when:

- You self-host Nexus.
- You run local development.
- You need authenticated server routes such as AI credentials, connected accounts, Splitwise, or screenshot import.

Create a Firebase project, enable Authentication, and add your app domain to authorized domains.

Browser-visible env vars:

- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
- `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
- `NEXT_PUBLIC_FIREBASE_APP_ID`
- `NEXT_PUBLIC_FIREBASE_PORTFOLIO_ID`

Server-only Firebase Admin env vars:

- `FIREBASE_ADMIN_PROJECT_ID`
- `FIREBASE_ADMIN_CLIENT_EMAIL`
- `FIREBASE_ADMIN_PRIVATE_KEY`

Notes:

- `NEXT_PUBLIC_*` values are visible in the browser.
- Preserve newline escaping in `FIREBASE_ADMIN_PRIVATE_KEY`.
- Hosted Nexus may manage Firebase for you.

More detail: [Setup Modes](setup-modes.md#local-development), [Security and Privacy](security-privacy.md).

## Upstox

Upstox supports connected account flows for India holdings and can improve India stock pricing support when configured.

Create an Upstox developer app, then set its redirect URI to:

```text
{APP_BASE_URL}/api/connections/upstox/callback
```

Local example:

```text
http://localhost:6868/api/connections/upstox/callback
```

Production example:

```text
https://your-domain.example/api/connections/upstox/callback
```

Env vars:

- `APP_BASE_URL`
- `UPSTOX_CLIENT_ID`
- `UPSTOX_CLIENT_SECRET`
- `UPSTOX_REDIRECT_URI`
- `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`
- `CONNECTED_ACCOUNTS_STATE_SECRET`

Keep `UPSTOX_CLIENT_SECRET`, encryption keys, and state secrets server-only.

Every refresh asks you to sign in on Upstox's own page. Nexus reads the holdings and signs out straight away, even when reading fails. The key is never stored. A sign-out that fails is tried three times, and Nexus tells you if Upstox may still hold the session open. Upstox ends it at 3:30 AM India time in any case. The refresh carries on and signs out if you close the tab. Only you can refresh your Upstox: the others see on Sources when it was last updated and that you have to sign in. A key stored by an earlier version is signed out and deleted the next time you refresh, sign in or disconnect.

More detail: [Capability and Cost Posture](capability-cost-posture.md#current-capabilities), [Troubleshooting](troubleshooting.md#oauth-integrations).

## Splitwise

Splitwise supports shared expense integration.

Create a Splitwise app, then set its redirect URI to:

```text
{APP_BASE_URL}/api/splitwise/callback
```

Local example:

```text
http://localhost:6868/api/splitwise/callback
```

Production example:

```text
https://your-domain.example/api/splitwise/callback
```

Env vars:

- `APP_BASE_URL`
- `SPLITWISE_CLIENT_ID`
- `SPLITWISE_CLIENT_SECRET`
- `SPLITWISE_REDIRECT_URI`
- `SPLITWISE_API_BASE_URL`
- `SPLITWISE_OAUTH_TOKEN_URL`
- `SPLITWISE_OAUTH_AUTHORIZE_URL`
- `SPLITWISE_STATE_SECRET`
- `INTEGRATION_TOKEN_ENCRYPTION_KEY`

Splitwise's API terms allow non-commercial use only. If Splitwise or an exchange rate is unavailable, Nexus keeps the last balance it read.

Default provider URLs:

- `SPLITWISE_API_BASE_URL=https://secure.splitwise.com/api/v3.0`
- `SPLITWISE_OAUTH_TOKEN_URL=https://secure.splitwise.com/oauth/token`
- `SPLITWISE_OAUTH_AUTHORIZE_URL=https://secure.splitwise.com/oauth/authorize`

More detail: [Troubleshooting](troubleshooting.md#oauth-integrations), [Security and Privacy](security-privacy.md#credential-storage).

## CAS parser

Nobody needs this to import a statement. **Update → Add a place → Indian statement (CAS)** reads the PDF in the browser and sends it nowhere; see [Updating holdings](sources.md).

The server route described here is older. No screen calls it. It exists only for someone who sets up a parser of their own, and it sends the PDF and its password to that parser.

Recommended self-hosted path:

- Run the parser service from `services/casparser-service/`.
- Point Nexus at that service with `CAS_PARSER_SERVICE_URL`.
- Keep the service private unless you intentionally expose it.

External fallback path:

- Use a casparser.in API key.
- Enable external fallback explicitly.
- Expect provider-side pricing or usage limits.

Env vars:

- `CAS_PARSER_SERVICE_URL`
- `CAS_PARSER_API_KEY`
- `CAS_PARSER_ALLOW_EXTERNAL_FALLBACK`

Use `CAS_PARSER_ALLOW_EXTERNAL_FALLBACK=true` only when you are comfortable sending CAS parsing requests to the external service.

More detail: [Capability and Cost Posture](capability-cost-posture.md#current-capabilities), [Troubleshooting](troubleshooting.md#cas-parser).

## Google Drive

Google Drive supports Drive sync, backup, or export workflows when configured.

### Prices from Google

With the same client ID, a user can connect a price sheet in **Update → Connections**. Nexus creates a spreadsheet called **Nexus Prices** in that user's own Drive, writes ticker symbols and `GOOGLEFINANCE` formulas to it, and reads the results.

- Enable the **Google Drive API** and the **Google Sheets API** in the Google Cloud project that owns the client ID. Both are free.
- The only permission is `drive.file`, which reaches files Nexus created and nothing else.
- The access token stays in browser memory for about an hour. There is no refresh token, and nothing is sent to the Nexus server.
- The sheet never holds quantities, values, names or accounts.
- Google's prices are shown on the connected device only and are not written to Firestore, because Google's terms do not allow storing the data. Other household members see prices from the other sources.
- Google covers `NASDAQ`, `NYSE`, `AMEX`, `NYSEARCA`, `BATS`, `TSE`, `CVE`, `CNSX`, `NSE`, `BOM`, `FRA` and `TYO` here. `NEOE`, `LON` and anything Google does not answer for keep the other sources. Indian funds with a confirmed `AMFI:` code stay with AMFI.
- Prices can be delayed by up to 20 minutes and are for information only, not for trading or professional use.

Create a Google Cloud OAuth client for a browser application and allow your app origin.

Typical authorized JavaScript origins:

```text
http://localhost:6868
https://your-domain.example
```

Env var:

- `VITE_GOOGLE_CLIENT_ID`

Notes:

- `VITE_GOOGLE_CLIENT_ID` is browser-visible and is not a secret.
- The OAuth client should be scoped for the Drive behavior Nexus uses.
- Hosted users may still need to bring their own Google client ID.

More detail: [Capability and Cost Posture](capability-cost-posture.md#current-capabilities).

## AI credentials

AI is optional. Use it for assistant features, screenshot import, and AI-assisted parsing.

Supported paths:

- User-provided AI key stored in Nexus settings and encrypted at rest.
- Server-side key configured by a self-hoster or hosted operator.

Server-side env vars:

- `GEMINI_API_KEY`
- `GOOGLE_API_KEY`
- `NEXUS_AI_MODEL`
- `NEXUS_AI_SERVER_KEY_EMAILS`: who may use the server key. Without it nobody can, so strangers who sign up cannot spend your quota.

Credential storage support may require one of:

- `INTEGRATION_TOKEN_ENCRYPTION_KEY`
- `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`
- `SETTINGS_ENCRYPTION_KEY`

Authenticated AI routes also need:

- `FIREBASE_ADMIN_PROJECT_ID`
- `FIREBASE_ADMIN_CLIENT_EMAIL`
- `FIREBASE_ADMIN_PRIVATE_KEY`

Notes:

- Do not put AI secrets in `NEXT_PUBLIC_*` or `VITE_*` variables.
- User-stored AI credentials are encrypted at rest.
- Nexus can work without AI.

More detail: [Troubleshooting](troubleshooting.md#ai-and-screenshot-import), [Security and Privacy](security-privacy.md#credential-storage).

## Pricing keys

Nexus can track manual assets without pricing keys. Pricing keys improve automated market refresh coverage.

Free or no-key paths:

- Manual prices.
- Yahoo Finance fallback for many tickers.
- AMFI NAV data for India mutual funds.

Optional provider keys:

- `MASSIVE_API_KEY` for US equity pricing.
- `ALPHA_VANTAGE_API_KEY` as fallback US equity pricing.
- `FINNHUB_API_KEY` is declared but currently unsupported.
- `LOGO_DEV_SECRET_KEY` for server-side logo resolution.
- `VITE_LOGO_DEV_PUBLISHABLE_KEY` for browser-visible logo lookup.

Provider-specific notes:

- Upstox credentials may be required for India stock pricing through Upstox-backed flows.
- Logo.dev keys are for branding, not prices.
- Supported exchange prefixes: `NASDAQ`, `NYSE`, `AMEX`, `NYSEARCA`, `BATS`, `TSE`/`TSX`, `CVE`/`TSXV`, `NEOE` (Cboe Canada), `CNSX` (CSE), `NSE`, `BOM`/`BSE`, `LON`, `FRA` and `TYO`. A ticker on any other exchange gets no price; it is never looked up as a U.S. symbol.
- `NEOE`, `CNSX` and `LON` listings are priced through Yahoo only.
- A quote in a currency the exchange does not use is dropped, and the saved price stays.
- Indian mutual funds are priced by AMFI scheme code or ISIN, or by a name that states the exact scheme, plan (Direct or Regular) and option (Growth or IDCW). Otherwise, open **Edit Ticker**, choose **Check quote** and pick the fund. Nexus saves it as `AMFI:<scheme code>`.
- Google Finance `MUTF_IN:` codes also need that step, unless Prices from Google is connected and returns a NAV for them.
- Numeric BSE codes such as `BOM:500325` have no dependable free price source. Use the symbol: `BOM:RELIANCE` or `NSE:RELIANCE`.
- Server-only price keys should not be exposed in browser-visible variables.

More detail: [Capability and Cost Posture](capability-cost-posture.md#current-capabilities), [Troubleshooting](troubleshooting.md#price-refresh).
