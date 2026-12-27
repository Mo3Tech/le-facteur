import { defineConfig } from '@playwright/test'

// Chaque test démarre son propre serveur sur des données neuves : ils peuvent tous tourner en parallèle.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  reporter: [['line']],
  use: { trace: 'off', actionTimeout: 5_000, locale: 'fr-CA', timezoneId: 'America/Toronto', viewport: { width: 390, height: 844 } },
})
