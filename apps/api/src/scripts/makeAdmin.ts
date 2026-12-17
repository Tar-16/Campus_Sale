import { loadConfig } from '../config.js';
import { createDb } from '../db.js';

/**
 * Promote an existing user to ADMIN:  npm run make-admin -- someone@college.edu
 *
 * There is no self-service path to ADMIN and no admin sign-up, so the first
 * admin is made here, from a shell with database access. The user must already
 * exist (log in once by email OTP first).
 */
async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error('Usage: npm run make-admin -- <email>');
    process.exit(2);
  }

  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  try {
    const user = await db.user.findUnique({ where: { email } });
    if (!user) {
      console.error(
        `No user with email ${email}. They must log in once (email OTP) before being promoted.`,
      );
      process.exit(1);
    }
    if (user.role === 'ADMIN') {
      console.log(`${email} is already an ADMIN.`);
      return;
    }
    await db.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
    console.log(`${email} is now an ADMIN.`);
    console.log('Their existing access tokens still say STUDENT until they expire or refresh.');
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
