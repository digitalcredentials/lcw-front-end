import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Brand from '../components/Brand';
import ConfirmSignIn from '../components/ConfirmSignIn';
import ReceivedCredentials from '../components/ReceivedCredentials';
import LoadingLabel from '../components/LoadingLabel';
import FailureText from '../components/FailureText';
import { claimLinkFrom } from '../lib/claimLink';
import { runExchange, saveCredential, type ClaimResult } from '../lib/claim';
import { saveClaimed, sharedSuggestion } from '../lib/claimed';
import { normalizeTags } from '../lib/credentials';
import { suggestTag } from '../lib/collectionName';
import { credentialName } from '../lib/linkedin';
import { getSessionWASClient } from '../lib/was';
import { isAuthenticated } from '../lib/auth';
import { describeError, isSessionEnded, type Failure } from '../lib/errors';

// The page a claim link opens (src/lib/claimLink.ts): an issuer's page
// sends the person here, in the same window, and the wallet collects the
// credential itself and then shows it in the wallet. There is no wallet
// chooser and no second window, so it works where those do not (a mail
// app's own browser, for one), and the person ends up in their wallet.
//
// The steps are the wallet chooser window's (src/chapi/ChapiPage.tsx),
// with one before them: the link can come from anywhere, so the page first
// says where the credential would be collected from and asks. Then: confirm
// who is there (this window has no session unless the wallet is already
// open in it), run the exchange, choose tags, save, and open the list.

type Phase =
  | { step: 'confirm' }
  | { step: 'sign-in' }
  | { step: 'claiming' }
  // The issued credentials, shown with the tags they will be saved under
  | { step: 'choose'; claim: ClaimResult }
  | { step: 'error'; failure: Failure };

// Whether this window has a session it can use
async function signedIn(): Promise<boolean> {
  return isAuthenticated() && Boolean(await getSessionWASClient());
}

// One claim per link: another link in the same window starts from its own
// first step, not from wherever the last one stopped
export default function RequestPage() {
  const [params] = useSearchParams();
  return <Request key={params.toString()} params={params} />;
}

function Request({ params }: { params: URLSearchParams }) {
  const navigate = useNavigate();
  const link = useMemo(() => claimLinkFrom(params), [params]);
  const [phase, setPhase] = useState<Phase>({ step: 'confirm' });
  // The tags the credentials are saved under, as typed
  const [tagsDraft, setTagsDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<Failure | null>(null);
  // Which of the claim's credentials are already stored (their positions),
  // so a Save pressed again after a failure stores only the rest
  const savedRef = useRef<Set<number>>(new Set());

  // Leaving without collecting: back to the page that sent the person here,
  // or to the wallet when this window has nowhere to go back to
  function leave() {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigate('/files', { replace: true });
    }
  }

  // Runs the issuer's exchange and moves on to the save step
  async function claim(exchangeUrl: string) {
    setPhase({ step: 'claiming' });
    // The address came in a link: the wallet signs only for that site
    const claimed = await runExchange(exchangeUrl, { ownDomainOnly: true });
    savedRef.current = new Set();
    setTagsDraft(sharedSuggestion(claimed.credentials.map(suggestTag)));
    setSaveError(null);
    setPhase({ step: 'choose', claim: claimed });
  }

  async function start(exchangeUrl: string) {
    try {
      if (!(await signedIn())) {
        setPhase({ step: 'sign-in' });
        return;
      }
      await claim(exchangeUrl);
    } catch (err) {
      setPhase({ step: 'error', failure: describeError('claim', err) });
    }
  }

  async function save() {
    if (phase.step !== 'choose') {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const tags = normalizeTags(tagsDraft.split(','));
      const { credentials } = phase.claim;
      await saveClaimed({ credentials, saved: savedRef.current, save: (credential) => saveCredential({ tags, credential }) });
      // Into the wallet, which says what was added. Replacing this entry
      // keeps Back from running the link again.
      navigate('/files', { replace: true, state: { added: credentials.map(credentialName) } });
    } catch (err) {
      if (isSessionEnded(err)) {
        setPhase({ step: 'error', failure: describeError('save-claim', err) });
      } else {
        setSaveError(describeError('save-claim', err));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-md p-8">
        <div className="mb-5"><Brand /></div>

        {!link && (
          <div className="space-y-4">
            <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              This link can&#39;t be used to add a credential: it names no address the wallet can collect one from. Go
              back to the issuer&#39;s page and try again.
            </p>
            <button onClick={() => navigate('/files', { replace: true })} className="w-full border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2">
              Open my wallet
            </button>
          </div>
        )}

        {link && phase.step === 'confirm' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-800">Add a credential to your wallet?</h2>
            <p className="text-sm text-gray-700">
              {link.issuerHost ? (
                <>
                  <span className="font-semibold text-gray-900">{link.issuerHost}</span> sent you here to collect a
                  credential.
                </>
              ) : (
                'This link is for collecting a credential.'
              )}
            </p>
            <p className="text-sm text-gray-500">
              If you continue, your wallet collects it from{' '}
              <span className="font-medium text-gray-700" data-testid="exchange-host">{link.exchangeHost}</span> and shows
              it to you before anything is saved.
            </p>
            <div className="flex gap-2">
              <button onClick={leave} className="flex-1 border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2">
                Cancel
              </button>
              <button
                onClick={() => void start(link.exchangeUrl)}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm rounded-lg px-4 py-2"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {link && phase.step === 'sign-in' && (
          <ConfirmSignIn
            purpose="save"
            cancelLabel="Cancel"
            onCancel={leave}
            onSignedIn={async () => {
              try {
                await claim(link.exchangeUrl);
              } catch (err) {
                setPhase({ step: 'error', failure: describeError('claim', err) });
              }
            }}
          />
        )}

        {link && phase.step === 'claiming' && (
          <p className="text-sm">
            <LoadingLabel label={`Getting your credential from ${link.issuerHost ?? link.exchangeHost}…`} />
          </p>
        )}

        {link && phase.step === 'choose' && (
          <ReceivedCredentials
            credentials={phase.claim.credentials}
            tags={tagsDraft}
            onTagsChange={(value) => {
              setTagsDraft(value);
              setSaveError(null);
            }}
            saving={saving}
            error={saveError}
            onCancel={leave}
            onSave={save}
          />
        )}

        {link && phase.step === 'error' && (
          <div className="space-y-4">
            <div role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <FailureText failure={phase.failure} />
            </div>
            <div className="flex gap-2">
              <button onClick={leave} className="flex-1 border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2">
                Go back
              </button>
              <button
                onClick={() => navigate('/files', { replace: true })}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm rounded-lg px-4 py-2"
              >
                Open my wallet
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
