import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['server/test/**/*.test.ts', 'client/src/**/*.test.ts', 'client/src/**/*.test.tsx'],
    fileParallelism: false,
  },
});