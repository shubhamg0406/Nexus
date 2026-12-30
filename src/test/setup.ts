import '@testing-library/jest-dom/vitest';

// Component test files import this for the DOM; plain Node tests have no use for it.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react');
  // The default of one second is too short on a busy machine, which made form tests fail at random.
  configure({ asyncUtilTimeout: 5000 });
}
