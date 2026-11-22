import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not auto-load .env. Load the repo-root .env (the same file
// docker-compose reads) so DATABASE_URL and POSTGRES_PORT stay in one place.
// Variables already set in the environment (e.g. CI) win over the file.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// Prisma 7 keeps the connection URL here, not in schema.prisma.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    // Fallback lets `prisma generate` run in CI without a database.
    url: process.env.DATABASE_URL ?? 'postgresql://campus:campus@localhost:5433/campus_sale',
  },
});
