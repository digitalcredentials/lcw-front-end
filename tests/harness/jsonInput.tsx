import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import JSONInput from '../../src/components/JSONInput';

// Test-only: renders the JSON editor from Add Credential on its own, so
// tests/phone-text-size.spec.ts can check its text size in the dev server's
// page without a signed-in session. The dev server serves this file; the app
// never imports it.
export function show() {
  const host = document.createElement('div');
  host.id = 'json-input-harness';
  document.body.append(host);
  flushSync(() => createRoot(host).render(<JSONInput text={'{\n  "name": "Test"\n}'} onChange={() => {}} />));
}
