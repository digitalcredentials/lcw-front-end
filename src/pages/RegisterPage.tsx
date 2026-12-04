import { useState, type FormEvent } from 'react';
import Brand from '../components/Brand';
import PasswordInput from '../components/PasswordInput';
import { Link, useSearchParams } from 'react-router-dom';
import { registerAccount } from '../lib/identity';
import { SIGNUP_START, type SignupProgress } from '../lib/identity/signupProgress';
import { identityConfig } from '../lib/identity/config';
import { SUPPORT_EMAIL, isRegistrationCodeRefused } from '../lib/identity/provision';
import { markWelcomePending } from '../lib/welcome';

export default function RegisterPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // An invitation's link carries the person's registration code
  // (#/register?code=...), which fills the field; it can still be edited
  const [searchParams] = useSearchParams();
  const [registrationCode, setRegistrationCode] = useState(() => searchParams.get('code')?.trim() ?? '');
  // "Contact me with news and updates": unticked unless the tester ticks it
  const [contactOptIn, setContactOptIn] = useState(false);
  const [error, setError] = useState('');
  // The server refused the registration code: a message with links of its
  // own, shown in place of `error`. Nothing was created and the code was not
  // spent, so the form stays as it is for a corrected code
  const [codeRefused, setCodeRefused] = useState(false);
  // Set once the back end has started the registration: the form gives way
  // to a "Check your email" state, so a second click cannot register again
  const [submitted, setSubmitted] = useState<{ message: string; email: string } | null>(null);
  const [loading, setLoading] = useState(false);
  // Registration mints the account's keys, creates its space and publishes
  // its identity, so it takes a few seconds; the button names which of three
  // steps is under way and a bar shows how far the work has got (#289)
  const [progress, setProgress] = useState<SignupProgress>(SIGNUP_START);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setCodeRefused(false);

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setProgress(SIGNUP_START);
    setLoading(true);

    try {
      // Registration finishes by email: the back end starts the registration
      // flow, which sends a confirmation link.
      const message = await registerAccount({
        email,
        passphrase: password,
        registrationCode,
        contactOptIn,
        config: identityConfig(),
        onProgress: setProgress,
      });
      setSubmitted({ message, email });
      // The first signed-in open on this browser offers the welcome credential.
      // Best effort: the registration has gone through, so blocked storage
      // must not bring the form (and a second registration) back.
      try {
        markWelcomePending(email);
      } catch (err) {
        console.error('Could not remember the welcome offer:', err);
      }
    } catch (err) {
      if (isRegistrationCodeRefused(err)) {
        setCodeRefused(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to register. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <header className="text-center mb-6">
          <Brand centered />
          {/* The alpha notice (#194). The wording is agreed text: change it
              only with the issue. */}
          <p role="note" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-left text-xs leading-relaxed text-amber-900">
            <span className="font-semibold">Alpha:</span> an early test version. Use the test badge, not your
            real credentials. We don&#39;t plan to change or reset the alpha while it runs, but we may take it
            offline if something goes seriously wrong. When the alpha ends, we delete every account and
            everything in it.
          </p>
        </header>
        <div className="w-full bg-white rounded-2xl shadow-md p-8">
        {submitted ? (
          <div role="status">
            <h2 className="text-2xl font-semibold text-gray-800 mb-4">Check your email</h2>
            <p className="text-sm text-gray-700">{submitted.message}</p>
            <p className="mt-2 text-sm text-gray-700">
              Sent to <span className="font-medium">{submitted.email}</span>.
            </p>
          </div>
        ) : (
        <>
        <h2 className="text-2xl font-semibold text-gray-800 mb-6">Create account</h2>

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
            <PasswordInput id="password" autoComplete="new-password" value={password} onChange={setPassword} />
          </div>

          <div>
            <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700 mb-1">
              Confirm password
            </label>
            <PasswordInput id="confirmPassword" autoComplete="new-password" value={confirmPassword} onChange={setConfirmPassword} />
            {/* What the recovery code is and how long it is kept (#194) */}
            <p className="mt-2 text-xs text-gray-500">
              If you forget your password, we can email you a recovery code. We keep one for your account,
              encrypted, until the alpha ends.
            </p>
          </div>

          <div>
            <label htmlFor="registrationCode" className="block text-sm font-medium text-gray-700 mb-1">
              Registration code
            </label>
            <input
              id="registrationCode"
              type="text"
              autoComplete="off"
              required
              value={registrationCode}
              onChange={(e) => setRegistrationCode(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              placeholder="Your registration code"
            />
          </div>

          <div className="flex items-start gap-2">
            <input
              id="contactOptIn"
              type="checkbox"
              checked={contactOptIn}
              onChange={(e) => setContactOptIn(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
            />
            <label htmlFor="contactOptIn" className="text-sm text-gray-700">
              Contact me with news and updates
              <span className="block text-xs text-gray-500">You can change this later in Settings.</span>
            </label>
          </div>

          {codeRefused && (
            <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              That registration code isn&#39;t valid or has already been used. Check it against your invitation
              email. If you&#39;ve already made an account with it,{' '}
              <Link to="/login" className="font-medium underline">
                sign in
              </Link>{' '}
              instead. To get a new code, email{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium underline">
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          )}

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
            {loading ? `${progress.label}…` : 'Create account'}
          </button>

          {loading && (
            <div
              role="progressbar"
              aria-label="Creating your account"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress.fraction * 100)}
              className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-100"
            >
              <div
                className="h-full rounded-full bg-indigo-600 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progress.fraction * 100}%` }}
              />
            </div>
          )}
          {/* A disabled button's text is not read out as it changes, so each
              step is also said here. Always in the page, so a screen reader
              is already watching it when the first step arrives */}
          <p role="status" className="sr-only">
            {loading ? `${progress.label}…` : ''}
          </p>
        </form>
        </>
        )}

        <p className="mt-5 text-sm text-gray-500 text-center">
          Already have an account?{' '}
          <Link to="/login" className="text-indigo-600 hover:text-indigo-700 font-medium">
            Sign in
          </Link>
        </p>
        </div>
      </div>
    </div>
  );
}
