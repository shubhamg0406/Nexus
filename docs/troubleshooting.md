# Troubleshooting

This page tracks setup issues that should eventually power in-app diagnostics.

## Firebase Auth

- Confirm all `NEXT_PUBLIC_FIREBASE_*` values are set for browser auth.
- Confirm `FIREBASE_ADMIN_*` values are set for authenticated server routes.
- Preserve newline escaping in `FIREBASE_ADMIN_PRIVATE_KEY`.

## OAuth Integrations

- Confirm `APP_BASE_URL` matches the deployed origin.
- Confirm provider redirect URIs match the configured callback route.
- Upstox callback: `{APP_BASE_URL}/api/connections/upstox/callback`.
- Splitwise callback: `{APP_BASE_URL}/api/splitwise/callback`.
- Confirm state/encryption secrets are present before testing OAuth.

## AI and Screenshot Import

- AI chat and screenshot import require sign-in, Firebase Admin, and either a server AI key or encrypted user AI credentials.
- User AI credentials require `INTEGRATION_TOKEN_ENCRYPTION_KEY`, `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`, or `SETTINGS_ENCRYPTION_KEY`.
- Server fallback reads `GEMINI_API_KEY` or `GOOGLE_API_KEY`.

## Indian statement (CAS)

- "This password does not open the PDF": for CDSL and NSDL it is usually the PAN in capital letters. For CAMS and KFintech it is the one you chose when you asked for the statement.
- "The statement says" another total: Nexus read less or more than the statement adds up to. The preview names the account. Do not save unless you know why.
- The PDF is read in the browser, so the server settings below make no difference to it.

## CAS Parser

Only for the older server route, which no screen uses.

- Prefer `CAS_PARSER_SERVICE_URL` for a self-hosted parser.
- External fallback requires `CAS_PARSER_API_KEY` and `CAS_PARSER_ALLOW_EXTERNAL_FALLBACK=true`.

## Price Refresh

- A failed lookup never changes a price or its date. The last good price stays visible with the day it is from.
- A source that gives no date leaves the price marked "Date unknown". Such a price is never counted as current.
- A price counts as up to date when it is from its market's last close or later. Weekends and holidays are taken into account.
- "Need attention" lists only holdings that a person has to fix, such as a missing or wrong ticker. Nexus tries a wrong ticker once a day until it is edited, and retries everything else by itself while it is open: after 30 minutes, then less often, up to every 4 hours. Closing and reopening it does not restart the wait. Your own Alpha Vantage or Finnhub key is used only when you tap refresh.
- Google prices stop after about an hour because the sign-in ends. Tap refresh to continue; meanwhile the other price sources are used.
- Yahoo fallback works for many tickers without keys.
- `MASSIVE_API_KEY` and `ALPHA_VANTAGE_API_KEY` improve US equity coverage.
- India stock pricing through Upstox requires configured Upstox credentials.
