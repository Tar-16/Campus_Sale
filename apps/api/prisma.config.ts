import { defineConfig } from 'prisma/config';

// Prisma 7 keeps the connection URL here, not in schema.prisma.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    // Fallback lets `prisma generate` run in CI without a database.
    url: process.env.DATABASE_URL ?? 'postgresql://campus:campus@localhost:5432/campus_sale',
  },
});
