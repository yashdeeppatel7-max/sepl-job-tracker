export type Role = 'director' | 'ceo' | 'admin' | 'accounts' | 'production_manager' | 'production_incharge' | 'petty_cash';

export const ROLE_LABEL: Record<Role, string> = {
  director: 'Director',
  ceo: 'CEO',
  admin: 'Admin',
  accounts: 'Accounts',
  production_manager: 'Production manager',
  production_incharge: 'Production incharge',
  petty_cash: 'Petty cash only',
};

export const ROLES = Object.keys(ROLE_LABEL) as Role[];

// These mirror the server rules in supabase/migrations/0001_schema.sql.
// They only decide what the app shows; the server enforces the real limits.
export const can = (role: Role | null | undefined, pettyCashFlag = false) => ({
  seeJobs: !!role && role !== 'petty_cash',
  // Petty cash (mirrors supabase/migrations/0026_petty_cash.sql)
  pettyCash: !!role && (pettyCashFlag || ['director', 'ceo', 'admin', 'accounts', 'petty_cash'].includes(role)),
  pcOwner: role === 'director' || role === 'ceo',          // withdraw, give cash, approve
  pcSeeAll: role === 'director' || role === 'ceo' || role === 'admin',
  pcBooks: role === 'director' || role === 'ceo' || role === 'admin' || role === 'accounts', // approved entries, Tally export
  pcEditHeads: role === 'director' || role === 'ceo' || role === 'admin',
  manageUsers: role === 'director' || role === 'ceo',
  manageJobs: role === 'director' || role === 'ceo' || role === 'admin',
  importExcel: role === 'director' || role === 'ceo' || role === 'admin',
  seeMoney: role === 'director' || role === 'ceo' || role === 'admin' || role === 'accounts',
  seeDespatch: role === 'director' || role === 'ceo' || role === 'admin' || role === 'accounts',
  recordDespatch: role === 'director' || role === 'ceo' || role === 'admin',
  updateProductionStages: role === 'director' || role === 'ceo' || role === 'admin' || role === 'production_manager' || role === 'production_incharge',
  updateFinanceStages: role === 'director' || role === 'ceo' || role === 'admin' || role === 'accounts',
});
