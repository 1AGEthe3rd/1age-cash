# Cash pre-launch

Production is read only for payments. Keep all CASH_ENABLE_* flags false and all pilot authorizations absent. The virtual Buy station is informational. The server rejects writes before payment handlers. Neither a successful redirect nor a wallet response is proof of payment.

The existing PostgreSQL ledger records Cash account credits in hundredths. It does not issue SPL tokens. The offline pilot reserves 1,000,000 USDC base units for 100 Cash minor units. This is a proposed purchase price. It is not an assurance of redemption, a USDC market quote or an assertion of reserves.

## Founder review

Set CASH_FOUNDER_SUBJECT only to the verified subject of the founder in the configured Page realm, through the Cash service's secret manager. Never substitute a handle, email or display name. Sign in to Cash and choose Balance → Commercial readiness. The read-only endpoint returns Cash order counts and unresolved receipt matches. It does not grant a treasury role, expose customer details or permit changes. Without the verified subject the dashboard stays closed.

## Verification

Run npm ci and npm run build:identity on Node 22 or later. Use TEST_DATABASE_URL only for a new disposable PostgreSQL database. CASH_TEST_PG18_SOCKET selects the isolated PG18 migration fixture described by the production test. Never point tests at hosted account data. The automatic pending-order scanner requires NODE_ENV=test and injected fixture RPC responses. It has no scheduled job or HTTP handler. It only considers pending USDC orders with a matching Cash payment route. Existing route locks and unique audit constraints protect against replay. A ledger receipt represents a matched internal credit, not an on-chain mint.

## Outstanding gates

Confirm production Page issuer and audience, verify the founder subject, document custody and signing policy, and verify the approved Mainnet 1AC mint, initialization history, decimals, current supply and mint authority. Resolve how ledger credit and on-chain settlement relate before any issuance to prevent double counting. Require separate security and legal clearance plus explicit founder approval. An approved future design still needs authenticated payment intent, payer binding, durable recovery and ongoing reconciliation. Keep Plus and other payment systems separate.
