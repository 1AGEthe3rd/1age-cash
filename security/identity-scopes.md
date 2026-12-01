# Cash API — 1AGE application-scope contract

Status: implementation proposal on an isolated branch. Not deployed. The Keycloak realm has not yet been verified to issue these custom scopes.

## Identity and ownership

- A 1AGE account is identified by the verified access-token issuer and immutable subject: `issuer#sub`.
- Email addresses, display names, 1AGE Names, business names and virtual-property names are not authentication credentials or ownership proofs.
- 1AGE Names may resolve an identity or destination. Authorization still comes from a verified account subject and the app's own permission checks.
- A valid identity token does not grant blanket access to every 1AGE application.

## Required Cash scopes

The API reads the OAuth `scope` claim as a space-delimited list and fails closed when a protected route lacks its exact scope.

| Scope | Protected routes |
| --- | --- |
| `cash:read` | `GET /api/cash/me`, `GET /api/cash/entitlements` |
| `cash:checkout` | `POST /api/cash/checkout` |
| `cash:redeem` | `POST /api/cash/redeem` |

The public health, identity-config and catalog endpoints do not receive account data and remain outside this account-scope check. Any future write route must receive its own narrowly defined scope before it is exposed.

## Keycloak token contract to configure and verify

For the `1age-cash` browser client, the issued access token must have:

- Exact configured issuer and dedicated audience `cash-api`
- `azp=1age-cash` and `typ=Bearer`
- Valid signature from the configured JWKS, `sub`, `iat`, `exp`
- A lifetime no longer than 15 minutes
- A space-delimited `scope` claim containing only the permissions granted to that client/session

Before deploying this branch, configure and verify the three Cash scopes in the 1AGE Identity Keycloak realm using a real staging access token. Do not guess the realm's current protocol mappers or overwrite its current configuration.

## Safety boundaries

- Scopes authorize API operations; they do not enable a feature flag.
- Cash checkout remains disabled unless separately approved and configured for test mode.
- Cash redemption remains disabled.
- Live payments, transfers, withdrawals, cash-out, token issuance and public registration remain disabled.
- Cash account and ledger data stay in the separate Cash database.
- AI tools or agents cannot grant themselves scopes, change account ownership, alter monetary rules, move funds or override human governance.
- No single studio operator role should become a universal network-governance authority.

## Staging acceptance checklist

1. Export and review the current Keycloak realm/client configuration without exposing secrets.
2. Add the three scopes to the Cash client using explicit protocol mappers or equivalent reviewed configuration.
3. Obtain real staging access tokens and inspect only non-secret claims.
4. Confirm allowed routes succeed with their exact scope and return 403 without it.
5. Confirm wrong audience, issuer, client, expired token and altered signature are rejected.
6. Run the full Cash test suite and a staging integration test before considering deployment.
7. Keep the Railway Cash staging service on its current branch until a separate deployment is explicitly approved.
