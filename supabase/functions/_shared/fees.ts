// Single source of truth for the TOC $5 per-player match fee (in cents).
// Shared by submit-result and resolve-dispute so treasury_ledger rows and
// metadata can never drift out of sync across match-finishing paths.
export const MATCH_FEE_CENTS = 500;
