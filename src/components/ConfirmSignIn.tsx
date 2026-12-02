import { useState } from 'react';
import PasswordInput from './PasswordInput';
import { loginWithPassphrase, loginWithPasskey, passkeySupported, setSession } from '../lib/identity';
import { identityConfig } from '../lib/identity/config';

// The sign-in a window makes for itself before it saves or shares: the
// wallet chooser's window (src/chapi/ChapiPage.tsx) and a claim link's page
// (src/pages/RequestPage.tsx). Such a window holds no session of the
// wallet's (sessionStorage is per window), so the user confirms who they
// are here, with a passkey or the same email and password, and the waiting
// flow resumes. The person is usually signed in to the wallet in another
// tab, so the wording says what the step is for (nobody else can add to, or
// share from, a wallet left open) instead of asking them to "sign in".
export default function ConfirmSignIn({
  purpose,
  onSignedIn,
  onCancel,
  cancelLabel = 'Close',
}: {
  purpose: 'save' | 'share';
  onSignedIn: () => Promise<void>;
  onCancel: () => void;
  // What the way out is called: the chooser's window closes; a page goes back
  cancelLabel?: string;
}) {
  const withPasskey = passkeySupported();
  const why =
    purpose === 'save'
      ? "To keep your wallet safe, confirm it's you before this credential is saved."
      : "To keep your wallet safe, confirm it's you before your credentials are shared.";
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const session = await loginWithPassphrase({ email, passphrase: password, config: identityConfig() });
      setSession(session);
      await onSignedIn();
    } catch (err) {
      const status = (err as { status?: number }).status;
      setError(status === 400 || status === 401 ? 'Invalid email or password.' : "We couldn't confirm it's you. Please try again.");
      setLoading(false);
    }
  }

  async function handlePasskey() {
    setError('');
    setLoading(true);
    try {
      setSession(await loginWithPasskey({ config: identityConfig() }));
      await onSignedIn();
    } catch (err) {
      console.error('Passkey sign-in failed:', err);
      setError("We couldn't confirm it's you with a passkey. Please try again.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      <h2 className="text-base font-semibold text-gray-800">{withPasskey ? 'Approve with your passkey' : "Confirm it's you"}</h2>
      <p className="text-sm text-gray-700">{why}</p>
      {withPasskey && (
        <>
          <button
            type="button"
            onClick={handlePasskey}
            disabled={loading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2"
          >
            Continue with passkey
          </button>
          <p className="pt-2 text-sm text-gray-600">No passkey on this browser? Use your password.</p>
        </>
      )}
      <div>
        <label htmlFor="chapi-email" className="block text-sm font-medium text-gray-700 mb-1">Email</label>
        <input
          id="chapi-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
        />
      </div>
      <div>
        <label htmlFor="chapi-password" className="block text-sm font-medium text-gray-700 mb-1">Password</label>
        <PasswordInput id="chapi-password" autoComplete="current-password" value={password} onChange={setPassword} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
      )}
      <button
        type="submit"
        disabled={loading}
        className={
          withPasskey
            ? 'w-full border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2'
            : 'w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2'
        }
      >
        {loading ? 'Confirming…' : 'Continue with password'}
      </button>
      <button type="button" onClick={onCancel} className="w-full border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2">
        {cancelLabel}
      </button>
    </form>
  );
}
