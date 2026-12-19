# Build 012 — Shared Cash integration (sandbox)
 
This is an opt-in extension of the existing Cash ledger, not a new balance system.
The existing Cash browser client and API remain unchanged. No app is connected
merely by committing this module.

## Staging activation
1. Verify the deployed Cash API issuer, audience, and current Cash client.
2. In the existing Keycloak realm, register or reuse each app's actual client.
   Grant the dedicated Cash API audience only to approved clients, preserve
   the existing stable subject, and use short-lived Bearer access tokens.
   Do not change Page's existing login or create a new identity realm.
3. Configure the existing staging service (not production):
   - NODE_ENV=staging
   - CASH_ENABLE_APP_INTEGRATION=true
   - CASH_APP_CLIENTS_JSON=[{"app":"page","origin":"https://page.example.test","client_id":"page-test"}]
   The example origin and client are placeholders, not actual configuration.
   Register exact verified HTTPS origins and client IDs. No wildcard origins.
4. Confirm the same sandbox database and schema used by the Cash lobby.
5. Run tests, verify two separate clients see the same account balance, and
   verify cross-app token rejection, invalid origins, expired tokens, duplicate
   purchase requests, insufficient balance and app-scoped entitlements.
6. Only then integrate the actual app UI using its existing identity adapter.

## API
All routes below are under /api/cash/apps. An approved exact Origin and a
verified Bearer token with the matching authorized client and Cash audience
are required. Origin is not authentication; token verification is mandatory.
- GET /me: shared balance_minor, suspension and feature availability.
- GET /catalog: approved products belonging to the calling app only.
- POST /redeem: {sku,request_key}; server sets the price and atomically debits.
- GET /entitlements: calling user's recorded purchases for this app only.

Copy the versioned experiences/shared/cash-client.mjs into each app's own
reviewed build. Provide the verified Cash API HTTPS origin and the existing
in-memory access token provider. Do not share tokens between apps, store them
in browser storage, send them into World iframes, or put them in URLs.
Use lobbyUrl('add') for top-ups; payment initiation remains on Cash itself.
Reuse the same purchase request key after a timeout. Never trust a displayed
balance or browser response as proof of fulfillment. A trusted app backend
must verify the entitlement with Cash using the authorized user access token
and its registered origin before granting a protected item. Never forward a
token to an untrusted origin.

## Scope
Page, World, Games, Quest, Space, Design, NLC, NNB, HQ1 and HQ2 are eligible for
explicit registration. The existing catalog still limits purchases to its
approved first-party product types; adding new products or app categories
requires catalog review. No Search, Store, Plus, Exchange, or $1AGE integration
is introduced here. No new prices, live charges, wallets, cash-out or physical
goods sales are enabled. App integration remains disabled until configured.
