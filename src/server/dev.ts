import { createApiApp } from './app.js';

/** One app per load of this module, so the Vite dev server rebuilds it when server code changes. */
export default createApiApp();
