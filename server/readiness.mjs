// Read-only, scoped to the exact Page subject. No activation switches.
export function isFounder(owner, issuer, subject) {
  return Boolean(subject && subject.trim() === subject && owner === issuer + '#' + subject);
}

export async function reviewCash(pool) {
  const {rows:[counts]} = await pool.query(`
    SELECT count(*) FILTER (WHERE o.state='pending') AS pending,
           count(*) FILTER (WHERE o.state='review') AS review,
           count(*) FILTER (WHERE o.state='paid' AND (l.id IS NULL OR a.signature IS NULL)) AS missing_receipts
    FROM cash_crypto_orders o
    LEFT JOIN solana_pay_routes r ON r.product='cash' AND r.order_id=o.id
      AND r.reference=o.reference AND r.subject_id=o.owner_id
    LEFT JOIN cash_payment_audit a ON a.order_id=o.id AND a.signature=r.settled_signature AND a.outcome='paid'
    LEFT JOIN cash_ledger l ON l.owner_id=o.owner_id AND l.delta_minor=o.cents
      AND l.kind='purchase' AND l.source_key='solana:'||a.signature
    WHERE o.state IN ('paid','pending','review')`);
  return {status:'Pre-launch', purchases:false, swaps:false, issuance:false,
    rate:'$1.00 USD = 1.00 1AC', ...counts};
}
