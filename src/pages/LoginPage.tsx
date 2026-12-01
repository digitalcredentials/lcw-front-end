import { useState, type FormEvent } from 'react';
import Brand from '../components/Brand';
import PasswordInput from '../components/PasswordInput';
import { Link, useNavigate } from 'react-router-dom';
import {
  loginWithPassphrase,
  loginWithPasskey,
  addPasskey,
  ensureRecoveryCode,
  setSession,
  passkeySupported,
  PasskeyCancelledError,
  PasskeyUnsupportedError,
  type Session,
} from '../lib/identity';
import { identityConfig } from '../lib/identity/config';
import { resetBadgeOffer } from '../lib/welcome';

export const RP_NAME = 'Learner Credential Wallet';
const DISMISSED_KEY = (email: string) => `lcw_passkey_offer_dismissed:${email.trim().toLowerCase()}`;

function offerDismissed(email: string): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY(email)) === 'true';
  } catch {
    return true;
  }
}

function dismissOffer(email: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY(email), 'true');
  } catch {
    // Nothing to remember with; the offer shows again next time.
  }
}

// After a sign-in, in the background: the account's recovery code is
// issued and handed to the back end when it holds none yet. Best effort:
// the user is signed in either way, and the next sign-in tries again.
function afterSignIn(session: Session): void {
  void ensureRecoveryCode({ session, config: identityConfig() }).catch((err) => {
    console.error('The recovery code could not be issued after sign-in:', err);
  });
}

function describe(err: unknown, fallback: string): string {
  if (err instanceof PasskeyCancelledError) {
    return 'The passkey step was cancelled.';
  }
  if (err instanceof PasskeyUnsupportedError) {
    return err.message;
  }
  const status = (err as { status?: number }).status;
  if (status === 400 || status === 401) {
    return 'Invalid email or password.';
  }
  // The fallback says nothing of the cause, so keep it in the console.
  console.error('Sign-in failed:', err);
  return fallback;
}

export default function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // After a password sign-in on a browser with passkey support, the page
  // offers to add a passkey before continuing: a passkey is what lets this
  // browser stay signed in and manage the account's spaces.
  const [offering, setOffering] = useState<Session | null>(null);

  function enter(session: Session) {
    setSession(session);
    // A sign-in offers the welcome credential again, if it is still due
    resetBadgeOffer();
    afterSignIn(session);
    navigate('/files');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      // The password derives the credential whose unlock Space holds the
      // account pointer; this visit then enters the account as a client of
      // its annex (src/lib/identity).
      const session = await loginWithPassphrase({ email, passphrase: password, config: identityConfig() });
      if (passkeySupported() && !offerDismissed(session.email)) {
        setSession(session);
        setOffering(session);
      } else {
        enter(session);
      }
    } catch (err) {
      setError(describe(err, 'Unable to connect. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  async function handlePasskeySignIn() {
    setError('');
    setLoading(true);
    try {
      enter(await loginWithPasskey({ config: identityConfig() }));
    } catch (err) {
      setError(describe(err, 'Unable to sign in with a passkey. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  async function handleAddPasskey() {
    if (!offering) {
      return;
    }
    setError('');
    setLoading(true);
    try {
      // The passkey becomes a credential of the account, and this browser
      // a remembered client of it: the session continues as that client
      const remembered = await addPasskey({ session: offering, config: identityConfig(), rpName: RP_NAME });
      dismissOffer(offering.email);
      enter(remembered);
    } catch (err) {
      setError(describe(err, 'The passkey could not be added. You can try again from Sign-in credentials.'));
    } finally {
      setLoading(false);
    }
  }

  function handleNotNow() {
    if (!offering) {
      return;
    }
    dismissOffer(offering.email);
    enter(offering);
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <header className="text-center mb-6">
          <Brand centered />
          {/* The alpha notice (#194). The wording is agreed text: change it
              only with the issue. */}
          <p role="note" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-left text-xs leading-relaxed text-amber-900">
            <span className="font-semibold">Alpha:</span> an early test version, for testing only. Thanks for
            helping us test it. Use the test badge, not your real credentials. We don&#39;t plan to change or
            reset the alpha while it runs, but we may take it offline if something goes seriously wrong. When
            the alpha ends, we delete every account and everything in it. To keep a copy, use Settings →
            Download my data.
          </p>
        </header>
        <div className="w-full bg-white rounded-2xl shadow-md p-8">
        {offering ? (
          <div role="status">
            <h2 className="text-2xl font-semibold text-gray-800 mb-1">Add a passkey?</h2>
            <p className="text-sm text-gray-500 mb-6">
              A passkey lets you sign in with your device&#39;s screen lock and keeps this browser signed
              in. Signing in with a passkey is also what lets you manage this account&#39;s spaces. You can
              add one now or later from Sign-in credentials.
            </p>
            {error && (
              <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={handleAddPasskey}
              disabled={loading}
              className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2.5 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              {loading ? 'Adding the passkey…' : 'Add a passkey'}
            </button>
            <button
              type="button"
              onClick={handleNotNow}
              disabled={loading}
              className="mt-3 w-full border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2.5"
            >
              Not now
            </button>
          </div>
        ) : (
        <>
        <h2 className="text-2xl font-semibold text-gray-800 mb-1">Sign in</h2>
        <p className="text-sm text-gray-500 mb-6">Enter your credentials to continue</p>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1">
              Password
            </label>
            <PasswordInput id="password" autoComplete="current-password" value={password} onChange={setPassword} />
          </div>
          <p className="text-xs text-gray-500">
            A password signs you in for this tab only. To stay signed in on this browser, add a passkey after signing in.
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2.5 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        {passkeySupported() && (
          <button
            type="button"
            onClick={handlePasskeySignIn}
            disabled={loading}
            className="mt-3 w-full border border-gray-300 hover:bg-gray-50 disabled:bg-gray-100 text-gray-700 font-medium text-sm rounded-lg px-4 py-2.5"
          >
            Sign in with a passkey
          </button>
        )}
        </>
        )}
        {!offering && (
          <p className="mt-4 text-sm text-center">
            <Link to="/forgot" className="text-indigo-600 hover:text-indigo-700 font-medium">
              Forgot your password?
            </Link>
          </p>
        )}
        <p className="mt-5 text-sm text-gray-500 text-center">
          Need an account?{' '}
          <Link to="/register" className="text-indigo-600 hover:text-indigo-700 font-medium">
            Create one
          </Link>
        </p>
        </div>
      </div>
    </div>
  );
}
