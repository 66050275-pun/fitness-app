/** The page of the AI credits in the classic look. ai-credits-screen.test.ts has the tests, and runs them in the glass plate look. */
Object.assign(globalThis, { testLook: 'classic' });
await import('./ai-credits-screen.test.ts');
export {};
