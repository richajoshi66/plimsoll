/** Something the caller asked for that the ledger cannot give. Safe to show to the caller. */
export type LedgerErrorCode = "unknown_publication" | "future_moment" | "duplicate_leg";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  constructor(code: LedgerErrorCode, message: string) {
    super(message);
    this.name = "LedgerError";
    this.code = code;
  }
}
