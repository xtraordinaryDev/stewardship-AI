#!/usr/bin/env node
/**
 * Build script: compiles the Angular frontend and copies the output into
 * backend-py/static/ so the Python FastAPI server can serve it as a SPA.
 * After running this you only need to deploy the backend-py/ directory.
 */

const { execSync } = require('child_process');
const { cpSync, rmSync, existsSync } = require('fs');
const path = require('path');

const ROOT = __dirname;
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const BACKEND_STATIC = path.join(ROOT, 'backend-py', 'static');

// Angular 17 application builder outputs to dist/<project>/browser/
// Fall back to dist/<project>/ if the browser/ subdirectory doesn't exist.
const DIST_BROWSER = path.join(FRONTEND_DIR, 'dist', 'frontend', 'browser');
const DIST_FALLBACK = path.join(FRONTEND_DIR, 'dist', 'frontend');

console.log('\n=== Step 1: Building Angular (production) ===');
execSync('npx ng build --configuration production', {
  cwd: FRONTEND_DIR,
  stdio: 'inherit',
});

const distSource = existsSync(DIST_BROWSER) ? DIST_BROWSER : DIST_FALLBACK;
console.log(`\n=== Step 2: Copying ${distSource} → backend-py/static/ ===`);

if (existsSync(BACKEND_STATIC)) {
  rmSync(BACKEND_STATIC, { recursive: true, force: true });
}

cpSync(distSource, BACKEND_STATIC, { recursive: true });

console.log('\n✓ Build complete.');
console.log('  To run locally:  cd backend-py && uvicorn main:app --host 0.0.0.0 --port 8000');
console.log('  Then open:       http://localhost:8000\n');
