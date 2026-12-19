import type { Config } from '../config.js';

// Who the "Try as ..." buttons sign in as. They are accounts from the demo data
// (scripts/demo/history.ts), so `npm run demo:reset` has to have run.

const HANDLES = {
  buyer: 'kabir',
  seller: 'aarav',
  admin: 'admin',
} as const;

export type DemoRole = keyof typeof HANDLES;
export const DEMO_ROLES = Object.keys(HANDLES) as [DemoRole, ...DemoRole[]];

export const demoEmail = (config: Config, role: DemoRole) =>
  `${HANDLES[role]}@${config.allowedEmailDomains[0]!}`;

/** The shared accounts visitors must not be able to take away from each other. */
export const demoEmails = (config: Config): string[] =>
  config.demoMode ? DEMO_ROLES.map((role) => demoEmail(config, role)) : [];
