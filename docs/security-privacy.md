# Security and Privacy

Nexus handles financial data and provider credentials, so setup guidance should stay conservative.

## Secret Handling

- Server-only secrets must stay out of browser-visible env vars.
- `NEXT_PUBLIC_*` and `VITE_*` values are browser-visible and must be treated as public.
- `/api/setup/status` is public and returns only whether each setting is present, never its value.

## Credential Storage

User API keys and OAuth tokens are encrypted at rest with AES-256-GCM through `src/server/security/encryption.ts`.

Encryption key lookup order:

1. `INTEGRATION_TOKEN_ENCRYPTION_KEY`
2. `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`
3. `SETTINGS_ENCRYPTION_KEY`

Tokens and AI keys are encrypted this way. Holdings, notes and member emails are not: Google encrypts them on disk, but whoever administers the Firebase project can read them.

## Firestore Rules

The browser reads and writes `portfolios` directly, so [`firestore.rules`](../firestore.rules) is what keeps one family's portfolio away from another. The rules:

- allow only people with a verified email in `memberEmails` to read or edit a portfolio;
- let only an owner change members or ownership;
- let the browser create only the user's own personal portfolio, and delete none;
- deny every other collection (tokens, keys, OAuth states, AI history). Only the server uses those.

The rules have not been run against the Firestore emulator (it needs Java). Before you publish them on a project with real data:

1. In Firebase console → Firestore Database → Rules, copy the current rules somewhere safe.
2. Paste the new rules, open **Rules Playground**, and simulate as a member: `get`, `update` on `/portfolios/<your portfolio id>` must be allowed.
3. Simulate as another signed-in email: `get` and `update` must be denied. Repeat signed out.
4. Simulate `get` on `/ai_runs/anything` as a member: it must be denied.
5. Publish, then open the app as each family member, edit a holding and reload. If something is denied, publish the saved rules again.

If the current rules contain `allow read, write: if request.auth != null` under `match /{document=**}`, anyone with a Google account can read and change every portfolio. Replace them first. Earlier versions of these docs recommended that rule.

## Data Namespace

`NEXT_PUBLIC_FIREBASE_DATA_NAMESPACE` does not separate data today: every environment that uses the same Firebase project reads and writes the same `portfolios` collection. Use a second Firebase project, or mock mode, for development.

## Limits

The API limits requests per address: 300 a minute overall, 20 a minute for the AI assistant, 20 per 10 minutes for imports and account syncs, 10 an hour for account deletion. Counters live in memory, so on Vercel each running instance counts separately. This stops accidents and simple abuse, not a determined attack.

## Authenticated Server Routes

Routes that read or mutate user-specific finance data should require Firebase ID token verification through Firebase Admin.

Examples:

- AI chat
- AI credential storage
- screenshot import
- Upstox connected accounts
- Splitwise integration

## Self-Owned Firebase Security Model

When using "Bring Your Own Firebase" mode:

- **FirebaseClientConfig is public by design.** The apiKey, authDomain, projectId, storageBucket, messagingSenderId, and appId values are browser-visible in any Firebase web app. They identify your Firebase project but do not authorize access — Firestore security rules gate reads/writes based on authenticated user identity.

- **The config is stored in localStorage** keyed by your hosted Nexus user uid. This is the same pattern as Firebase SDK persistence. The config is not sent to any server.

- **Google sign-in happens against your Firebase project.** The ID token is issued by your project's Firebase Auth, and Firestore security rules use this token to authorize requests.

- **Server-side Admin credentials are separate.** The server's `FIREBASE_ADMIN_*` env vars are never exposed to the client. Self-owned mode does not use the server's Firebase Admin — all data operations happen client-side via the Firebase Web SDK.

### What Self-Owned Does NOT Protect Against

- The app (Nexus hosted deployment) still serves the JavaScript that reads/writes your Firestore. If you do not trust the hosted deployment, self-host Nexus instead.
- The workspace ownership choice (hosted vs self-owned) is stored in your browser's localStorage. Clearing localStorage or using a different device will reset this choice.

## Diagnostics Safety

Setup diagnostics should be public-safe:

- no OAuth tokens
- no API keys
- no encrypted blobs
- no user-specific connection state
- no account IDs
- no holdings data

Use authenticated endpoints for user-specific integration health.
