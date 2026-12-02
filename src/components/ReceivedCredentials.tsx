import FailureText from './FailureText';
import { credentialName, issuerName } from '../lib/linkedin';
import type { Failure } from '../lib/errors';

// The save step of a claim: what the issuer issued, the tags to save it
// under, and Save. Shown by the wallet chooser's window
// (src/chapi/ChapiPage.tsx) and by a claim link's page
// (src/pages/RequestPage.tsx) once the exchange has run. The credentials
// are already issued at this point, so Save only stores them.
export default function ReceivedCredentials({
  credentials,
  tags,
  onTagsChange,
  saving,
  error,
  onCancel,
  onSave,
}: {
  credentials: Record<string, unknown>[];
  // The tags as typed, comma-separated
  tags: string;
  onTagsChange: (value: string) => void;
  saving: boolean;
  // A failed save: the credentials are still held, so Save can be pressed again
  error: Failure | null;
  onCancel: () => void;
  onSave: () => void;
}) {
  // The issuer named on what was received
  const receivedFrom = credentials.length ? issuerName(credentials[0]) : null;
  return (
    <div className="space-y-4">
      {credentials.length === 1 ? (
        <p className="text-sm text-gray-600">
          You received <span className="font-medium text-gray-800">{credentialName(credentials[0])}</span>
          {receivedFrom ? ` from ${receivedFrom}` : ''}.
        </p>
      ) : (
        <div className="text-sm text-gray-600">
          <p>
            You received {credentials.length} credentials{receivedFrom ? ` from ${receivedFrom}` : ''}:
          </p>
          <ul className="mt-1 list-disc pl-5" data-testid="received-credentials">
            {credentials.map((credential, index) => (
              <li key={index} className="font-medium text-gray-800">
                {credentialName(credential)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <label htmlFor="tags" className="block text-sm font-medium text-gray-700 mb-1">
          Tags
        </label>
        <input
          id="tags"
          type="text"
          value={tags}
          onChange={(e) => onTagsChange(e.target.value)}
          placeholder="e.g. Degrees, University of Toronto"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <p className="mt-1 text-xs text-gray-500">
          Separate tags with commas. {credentials.length > 1 ? 'They go on each credential. ' : ''}You can change them later in the wallet.
        </p>
      </div>
      {error && (
        <div role="alert" className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          <FailureText failure={error} />
        </div>
      )}
      <div className="flex gap-2">
        <button onClick={onCancel} className="flex-1 border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg px-4 py-2">
          Cancel
        </button>
        <button
          onClick={onSave}
          disabled={saving}
          className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-medium text-sm rounded-lg px-4 py-2"
        >
          {saving ? 'Saving…' : credentials.length > 1 ? `Save ${credentials.length} credentials` : 'Save'}
        </button>
      </div>
    </div>
  );
}
