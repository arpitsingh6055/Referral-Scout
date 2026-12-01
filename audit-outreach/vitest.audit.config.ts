import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['audit-outreach/**/*.test.ts'],
    restoreMocks: true,
  },
});
