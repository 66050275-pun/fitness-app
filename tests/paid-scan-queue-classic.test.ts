/** Scans with credits in the classic look. paid-scan-queue.test.ts has the tests, and runs them in the glass plate look. */
Object.assign(globalThis, { testLook: 'classic' });
await import('./paid-scan-queue.test.ts');
export {};
