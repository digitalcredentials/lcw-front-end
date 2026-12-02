import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { clearToken, getEmail } from '../lib/auth';
import { stopReplica } from '../lib/replica/replica';
import { registerWallet, unregisterWallet, isWalletEnabled } from '../lib/chapi';
import { isWelcomePending, clearWelcomePending, requestWelcomeCredential, dismissBadgeOffer, isBadgeOfferDismissed, walletHoldsNoCredential } from '../lib/welcome';
import { badgeUnavailable } from '../lib/badgeStatus';
import LoadingLabel from './LoadingLabel';
import { pluginPages } from '../plugins';
import FailureText from './FailureText';
import ExportDataModal from './ExportDataModal';
import ImportDataModal from './ImportDataModal';
import { describeError, type Failure } from '../lib/errors';
import { feedbackPageUrl } from '../lib/welcomePage';

// Where Share feedback goes; fixed for the deployment
const feedbackUrl = feedbackPageUrl();

// The signed-in layout: the product title and navigation run down a left
// sidebar (My Credentials, one link per registered plugin such as Credential
// Issuer, Settings — which holds the browser-wallet registration — and Sign
// Out at the bottom, under Share feedback when the deployment has a welcome
// page); pages render into the main column. On a phone (below
// Tailwind's md, 768px) the title runs across the top instead, and the links
// fold away behind a menu button (three lines; an X while open).
export default function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  // Phones only: the folded-away links show while the menu was opened on this
  // very location, so any navigation (a link, Back, or code) folds them again.
  // Forgotten once the location moves on, so Back to it doesn't reopen them.
  const [menuOpenAt, setMenuOpenAt] = useState<string | null>(null);
  if (menuOpenAt !== null && menuOpenAt !== location.key) {
    setMenuOpenAt(null);
  }
  const menuOpen = menuOpenAt === location.key;
  // Open on a settings page, so the page's own link shows as the active item
  const [settingsOpen, setSettingsOpen] = useState(pathname.startsWith('/settings'));
  // 'unknown' until the CHAPI permission is queried; then reflects reality
  const [walletState, setWalletState] = useState<'unknown' | 'enabled' | 'disabled'>('unknown');
  // Which of the Settings actions on the browser wallet is running
  const [walletBusy, setWalletBusy] = useState<false | 'toggle' | 'again'>(false);
  const [walletError, setWalletError] = useState<Failure | null>(null);
  const [walletNotice, setWalletNotice] = useState('');
  // Settings → Download my data, Import my data
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Shown when the wallet opens while the browser wallet is not enabled; at
  // most once per tab session
  const [enablePromptOpen, setEnablePromptOpen] = useState(false);
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptError, setPromptError] = useState<Failure | null>(null);

  // The welcome-credential flow, offered on the first open after this
  // browser registered the account, and again at every sign-in for as long
  // as the wallet holds no credential (the reminder): offer (name entry) ->
  // chapi (enable the browser wallet, skipped when already enabled) ->
  // sending -> sent. Declining it, or sending the email, puts it away until
  // the next sign-in.
  const [welcomeStep, setWelcomeStep] = useState<'offer' | 'chapi' | 'sending' | 'sent' | null>(null);
  const [welcomeReminder, setWelcomeReminder] = useState(false);
  const [welcomeName, setWelcomeName] = useState('');
  const [welcomeError, setWelcomeError] = useState<Failure | null>(null);

  // Queried at mount AND every time Settings opens: the mount-time query can
  // race the CHAPI mediator's setup and mis-report, so opening the menu
  // re-checks the real permission state.
  function refreshWalletState() {
    return isWalletEnabled()
      .then((enabled) => {
        setWalletState(enabled ? 'enabled' : 'disabled');
        return enabled;
      })
      .catch(() => {
        setWalletState('unknown');
        return null;
      });
  }

  useEffect(() => {
    // A pending welcome flow replaces the generic enable-wallet prompt: its
    // own CHAPI step covers enabling.
    // No offer in this visit once it was put away, and none at all once the
    // account has collected as many badges as it may
    const dismissed = isBadgeOfferDismissed() || badgeUnavailable();
    const welcomePending = !dismissed && isWelcomePending(getEmail());
    if (welcomePending) {
      setWelcomeStep('offer');
    }
    // Not the first open: the offer is made again while the wallet is empty
    const reminding = welcomePending || dismissed ? Promise.resolve(false) : walletHoldsNoCredential();
    void Promise.all([refreshWalletState(), reminding]).then(([enabled, remind]) => {
      if (remind) {
        setWelcomeReminder(true);
        setWelcomeStep('offer');
        return;
      }
      // Only a definitive "not enabled" prompts; a failed query does not
      if (!welcomePending && enabled === false && !sessionStorage.getItem('lcw_wallet_prompt_dismissed')) {
        setEnablePromptOpen(true);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Emails the claim link through the test issuer, then confirms in-wallet.
  async function sendWelcomeCredential() {
    const email = getEmail();
    if (!email) {
      return;
    }
    setWelcomeStep('sending');
    setWelcomeError(null);
    try {
      await requestWelcomeCredential(welcomeName.trim(), email);
      clearWelcomePending();
      dismissBadgeOffer();
      setWelcomeStep('sent');
    } catch (err) {
      setWelcomeError(describeError('welcome-email', err));
      setWelcomeStep('offer');
    }
  }

  // The offer was accepted: ask about CHAPI unless the browser wallet is
  // already enabled, in which case there is nothing to ask.
  function acceptWelcomeOffer() {
    if (walletState === 'enabled') {
      void sendWelcomeCredential();
    } else {
      setWelcomeError(null);
      setWelcomeStep('chapi');
    }
  }

  async function enableWalletForWelcome() {
    setWelcomeError(null);
    try {
      await registerWallet();
      setWalletState('enabled');
    } catch (err) {
      setWelcomeError(describeError('enable-wallet', err));
      return;
    }
    await sendWelcomeCredential();
  }

  // Declined for now: it is offered again at the next sign-in, for as long
  // as the wallet holds no credential
  function declineWelcome() {
    clearWelcomePending();
    dismissBadgeOffer();
    setWelcomeStep(null);
  }

  function dismissEnablePrompt() {
    sessionStorage.setItem('lcw_wallet_prompt_dismissed', 'true');
    setEnablePromptOpen(false);
  }

  async function enableFromPrompt() {
    setPromptBusy(true);
    setPromptError(null);
    try {
      await registerWallet();
      setWalletState('enabled');
      dismissEnablePrompt();
    } catch (err) {
      setPromptError(describeError('enable-wallet', err));
    } finally {
      setPromptBusy(false);
    }
  }

  function toggleSettings() {
    setSettingsOpen((open) => {
      if (!open) {
        refreshWalletState();
      }
      return !open;
    });
  }

  async function toggleBrowserWallet() {
    setWalletBusy('toggle');
    setWalletError(null);
    setWalletNotice('');
    try {
      if (walletState === 'enabled') {
        await unregisterWallet();
        setWalletState('disabled');
      } else {
        await registerWallet();
        setWalletState('enabled');
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED') {
        clearToken();
        navigate('/login', { replace: true });
        return;
      }
      setWalletError(describeError('update-wallet', err));
    } finally {
      setWalletBusy(false);
    }
  }

  // Enabling again while the wallet shows Enabled. The wallet cannot always
  // see what the browser holds (src/lib/chapi.ts): in Safari, Enabled is the
  // wallet's own note of having enabled it here, and the browser deletes
  // the registration itself once the wallet chooser's site has gone a week
  // unvisited. A website's chooser then has no wallet to list, and this
  // puts the registration back. Where it is still there, nothing changes.
  async function enableWalletAgain() {
    setWalletBusy('again');
    setWalletError(null);
    setWalletNotice('');
    try {
      await registerWallet();
      setWalletState('enabled');
      setWalletNotice('Browser wallet enabled.');
    } catch (err) {
      setWalletError(describeError('enable-wallet', err));
    } finally {
      setWalletBusy(false);
    }
  }

  // Signing out ends this tab's session. A browser a passkey remembers
  // keeps its client record (a passkey tap is needed to open it either
  // way); "Forget this browser" under Sign-in credentials drops it.
  const [signingOut, setSigningOut] = useState(false);
  function signOut() {
    setSigningOut(true);
    // A remembered session's replica stops with it; its rows stay for the
    // next sign-in
    void stopReplica();
    clearToken();
    navigate('/login', { replace: true });
  }

  const itemClass = (active: boolean) =>
    `block w-full text-left rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      active
        ? 'bg-indigo-50 text-indigo-700'
        : 'text-gray-600 hover:bg-gray-100 hover:text-gray-800'
    }`;

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col md:flex-row">
      <aside className="w-full md:w-60 shrink-0 bg-white border-b md:border-b-0 md:border-r border-gray-200 flex flex-col">
        <div className={`flex items-center border-gray-200 md:border-b ${menuOpen ? 'border-b' : ''}`}>
          {/* The title links home: the credentials list */}
          <Link
            to="/files"
            className="flex-1 min-w-0 flex items-center gap-3 px-4 py-4 hover:bg-gray-50 transition-colors"
          >
            {/* The DCC mark (public/dcc-commons-mark.png, from badge-assets) */}
            <img src="/dcc-commons-mark.png" alt="" className="h-11 w-11 shrink-0" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-gray-800 leading-tight">
                Digital Credentials Commons
              </span>
              <span className="block text-sm text-gray-500 leading-tight">
                Learner Credential Wallet
              </span>
              {/* The alpha notice (#194): on every page, with nothing to
                  close it. In the top bar on a phone, so it shows while
                  the menu is folded. */}
              <span data-testid="alpha-notice" className="mt-1 block text-xs text-amber-800 leading-snug">
                <span className="font-semibold">Alpha:</span> an early test version. Everything is deleted when
                the alpha ends.
              </span>
            </span>
          </Link>
          {/* Three lines while folded, an X while open. Its name stays "Menu"
              for screen readers either way; aria-expanded says which. */}
          <button
            onClick={() => setMenuOpenAt(menuOpen ? null : location.key)}
            aria-label="Menu"
            aria-expanded={menuOpen}
            aria-controls="app-nav app-account"
            className="md:hidden mr-2 shrink-0 rounded-lg p-2.5 text-gray-600 hover:bg-gray-100 transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeWidth={1.8} d={menuOpen ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
            </svg>
          </button>
        </div>
        <nav id="app-nav" className={`${menuOpen ? '' : 'hidden'} md:block flex-1 px-3 py-4 space-y-1`} aria-label="Main">
          <Link to="/files" className={itemClass(pathname === '/files')}>
            My Credentials
          </Link>
          {/* One link per plugin page that wants one (src/plugins/index.ts) */}
          {pluginPages
            .filter(({ page }) => page.menu !== false)
            .map(({ plugin, page }) => (
              <Link
                key={plugin.id}
                to={page.path}
                className={itemClass(pathname === page.path)}
                title={page.description}
              >
                {plugin.title}
              </Link>
            ))}
          <button
            onClick={toggleSettings}
            aria-expanded={settingsOpen}
            className={itemClass(false)}
          >
            Settings
          </button>
          {settingsOpen && (
            <div className="ml-3 border-l border-gray-200 pl-3 space-y-1">
              <Link
                to="/settings/credentials"
                className={itemClass(pathname === '/settings/credentials')}
                title="The passwords, passkeys and recovery code that open this account"
              >
                Sign-in credentials
              </Link>
              <Link
                to="/settings/wallets"
                className={itemClass(pathname === '/settings/wallets')}
                title="The wallets connected to this account, and connecting another one"
              >
                Connected wallets
              </Link>
              <Link
                to="/settings/email"
                className={itemClass(pathname === '/settings/email')}
                title="Whether we may email you with news and updates"
              >
                Email updates
              </Link>
              <button
                onClick={() => setExportOpen(true)}
                title="Save every document in your spaces to one unencrypted file"
                className={itemClass(false)}
              >
                Download my data
              </button>
              <button
                onClick={() => setImportOpen(true)}
                title="Add the credentials from a downloaded data file back to your wallet"
                className={itemClass(false)}
              >
                Import my data
              </button>
              <p className="px-3 pt-2 text-xs uppercase tracking-wide">
                <span className="text-gray-400">Browser wallet: </span>
                {walletState === 'enabled' && (
                  <span className="font-semibold text-green-700">Enabled</span>
                )}
                {walletState === 'disabled' && (
                  <span className="font-semibold text-red-600">Disabled</span>
                )}
                {walletState === 'unknown' && <LoadingLabel label="Checking…" />}
              </p>
              {walletState === 'enabled' ? (
                <>
                  {/* Always offered while Enabled: the wallet cannot always
                      see that the browser has dropped the registration
                      (src/lib/chapi.ts) */}
                  <p className="px-3 text-xs text-gray-500">
                    If a website can&#39;t find your wallet, enable it again.
                  </p>
                  <button
                    onClick={enableWalletAgain}
                    disabled={walletBusy !== false}
                    title="Register this wallet with your browser again (CHAPI)"
                    className="block w-full text-left rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 disabled:text-gray-400 transition-colors"
                  >
                    {walletBusy === 'again' ? 'Working…' : 'Enable browser wallet again'}
                  </button>
                  <button
                    onClick={toggleBrowserWallet}
                    disabled={walletBusy !== false}
                    title="Remove this wallet's registration with your browser (CHAPI)"
                    className="block w-full text-left rounded-lg px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-60 transition-colors"
                  >
                    {walletBusy === 'toggle' ? 'Working…' : 'Disable browser wallet'}
                  </button>
                </>
              ) : (
                <button
                  onClick={toggleBrowserWallet}
                  disabled={walletBusy !== false || walletState === 'unknown'}
                  title="Register this wallet with your browser so issuer sites can offer it (CHAPI)"
                  className="block w-full text-left rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 disabled:text-gray-400 transition-colors"
                >
                  {walletBusy ? 'Working…' : 'Enable browser wallet'}
                </button>
              )}
              {walletNotice && (
                <p role="status" className="px-3 text-xs text-green-700">
                  {walletNotice}
                </p>
              )}
              {walletError && (
                <div role="alert" className="px-3 text-xs text-red-600">
                  <FailureText failure={walletError} />
                </div>
              )}
            </div>
          )}
        </nav>
        <div id="app-account" className={`${menuOpen ? '' : 'hidden'} md:block px-3 py-4 border-t border-gray-200`}>
          {/* The welcome site's feedback page, in a new tab so the wallet
              stays open; only on a deployment with a welcome page. The
              phone menu folds on the way, so the wallet's page is what the
              tester comes back to. */}
          {feedbackUrl && (
            <a
              href={feedbackUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => setMenuOpenAt(null)}
              className="mb-2 flex w-full items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-800 transition-colors"
            >
              Share feedback
              <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5" />
              </svg>
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
          {/* Who is signed in: the account's email, from the session */}
          <p className="px-3 pb-2 text-xs text-gray-500" data-testid="signed-in-as">
            Signed in as
            <span className="block truncate font-medium text-gray-700" title={getEmail() ?? ''}>
              {getEmail()}
            </span>
          </p>
          <button onClick={signOut} disabled={signingOut} className={itemClass(false)}>
            {signingOut ? 'Signing out…' : 'Sign Out'}
          </button>
        </div>
      </aside>
      <main className="flex-1 min-w-0">
        <div className="max-w-4xl mx-auto px-4 py-8">{children}</div>
      </main>

      {/* The welcome-credential flow, on the first open after registration */}
      {welcomeStep && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4">
          <div
            role="dialog"
            aria-label="Welcome Credential"
            className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6"
          >
            {welcomeStep === 'offer' && (
              <form onSubmit={(e) => { e.preventDefault(); acceptWelcomeOffer(); }}>
                <h2 className="text-lg font-semibold text-gray-800 mb-2">
                  {welcomeReminder ? 'Your Alpha Testing Badge is still available for collection.' : 'Welcome to your wallet!'}
                </h2>
                <p className="text-sm text-gray-600 mb-4">
                  To get you started — and to confirm everything is working
                  properly — we would like to issue you a welcome credential
                  from our test issuer. Enter the name you would like on the
                  credential.
                </p>
                <label htmlFor="welcome-name" className="block text-sm font-medium text-gray-700 mb-1">
                  Name
                </label>
                <input
                  id="welcome-name"
                  type="text"
                  autoFocus
                  value={welcomeName}
                  onChange={(e) => setWelcomeName(e.target.value)}
                  // The issuer refuses a name over 100 characters
                  maxLength={100}
                  placeholder="e.g. Robin Lee"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent mb-4"
                />
                {welcomeError && (
                  <div role="alert" className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    <FailureText failure={welcomeError} />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={declineWelcome}
                    className="border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2 transition-colors"
                  >
                    No thanks
                  </button>
                  <button
                    type="submit"
                    disabled={!welcomeName.trim()}
                    className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2 transition-colors"
                  >
                    Issue my credential
                  </button>
                </div>
              </form>
            )}

            {welcomeStep === 'chapi' && (
              <>
                <h2 className="text-lg font-semibold text-gray-800 mb-2">
                  Enable your browser wallet?
                </h2>
                <p className="text-sm text-gray-600 mb-3">
                  Claiming your welcome credential happens through your
                  browser, so we would like to register this wallet with it
                  (CHAPI). That also lets you receive credentials from other
                  issuers&#39; websites, not just ours.
                </p>
                <p className="text-sm text-gray-600 mb-4">
                  You can enable or disable this at any time under Settings.
                </p>
                {welcomeError && (
                  <div role="alert" className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    <FailureText failure={welcomeError} />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => void sendWelcomeCredential()}
                    className="border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2 transition-colors"
                  >
                    Skip for now
                  </button>
                  <button
                    onClick={() => void enableWalletForWelcome()}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm rounded-lg px-4 py-2 transition-colors"
                  >
                    Enable browser wallet
                  </button>
                </div>
              </>
            )}

            {welcomeStep === 'sending' && (
              <p className="text-sm text-gray-600 py-4 text-center">
                Sending your welcome credential email…
              </p>
            )}

            {welcomeStep === 'sent' && (
              <>
                <h2 className="text-lg font-semibold text-gray-800 mb-2">
                  Check your email
                </h2>
                <p className="text-sm text-gray-600 mb-5">
                  We have emailed a claim link for your welcome credential to{' '}
                  <span className="font-medium text-gray-800">{getEmail()}</span>.
                  Open the link and click <span className="font-medium">Add to Wallet</span> to
                  claim it into this wallet.
                </p>
                <div className="flex justify-end">
                  <button
                    onClick={() => setWelcomeStep(null)}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm rounded-lg px-4 py-2 transition-colors"
                  >
                    Done
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Shown once per tab session when the browser wallet is not enabled */}
      {exportOpen && <ExportDataModal onClose={() => setExportOpen(false)} />}
      {importOpen && (
        <ImportDataModal
          onClose={() => setImportOpen(false)}
          onDone={() => {
            setImportOpen(false);
            // The list, read again with what was added
            navigate('/files');
          }}
        />
      )}

      {enablePromptOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4"
          onClick={dismissEnablePrompt}
        >
          <div
            role="dialog"
            aria-label="Enable Browser Wallet"
            className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-gray-800 mb-2">
              Enable your browser wallet?
            </h2>
            <p className="text-sm text-gray-600 mb-3">
              Your browser wallet is not enabled. Enabling it registers this
              wallet with your browser, so that when an issuer offers you a
              credential or a verifier asks for one, your browser can hand the
              request to this wallet.
            </p>
            <p className="text-sm text-gray-600 mb-5">
              Without it, claiming and sharing credentials through other
              websites will not work. You can enable or disable it at any time
              under Settings.
            </p>
            {promptError && (
              <div role="alert" className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <FailureText failure={promptError} />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={dismissEnablePrompt}
                disabled={promptBusy}
                className="border border-gray-300 hover:bg-gray-50 disabled:opacity-60 text-gray-700 font-medium text-sm rounded-lg px-4 py-2 transition-colors"
              >
                Not now
              </button>
              <button
                onClick={enableFromPrompt}
                disabled={promptBusy}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2 transition-colors"
              >
                {promptBusy ? 'Working…' : 'Enable browser wallet'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
