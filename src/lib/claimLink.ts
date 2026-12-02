// A claim link: the address an issuer's page sends the person to so that
// this wallet collects a credential itself, in the same window, with no
// wallet chooser in between:
//
//   https://<wallet>/#/request?issuer=<the page's origin>&vc_request_url=<exchange URL>&challenge=<challenge>&auth_type=bearer
//
// The parameters are the Learner Credential Wallet app's request link's
// (https://lcw.app/request?...), so an issuer's page builds one link shape
// for the app and for this wallet. The wallet runs the VC API exchange at
// `vc_request_url`, as it does when the wallet chooser hands it a request
// (src/lib/claim.ts), and takes the challenge from the exchange itself; the
// link's `challenge` and `auth_type` are the app's and are not used here.
//
// A link can come from anywhere, so nothing in it is trusted: the page asks
// the person before the wallet contacts the address, and names it.

export interface ClaimLink {
  // The exchange the wallet runs
  exchangeUrl: string
  // The host the wallet will contact, shown to the person
  exchangeHost: string
  // The host of the page the link says it came from, when it names one. The
  // link's own statement, shown as that.
  issuerHost?: string
}

function httpUrl(value: string | null): URL | null {
  if (!value) {
    return null
  }
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

// The link's parts, or null when it is not a claim link this wallet can
// use: no exchange address, or one that is not HTTPS (a local stack's
// http://localhost is let through).
export function claimLinkFrom(params: URLSearchParams): ClaimLink | null {
  const exchange = httpUrl(params.get('vc_request_url'))
  if (!exchange) {
    return null
  }
  const local = exchange.hostname === 'localhost' || exchange.hostname === '127.0.0.1'
  if (exchange.protocol !== 'https:' && !local) {
    return null
  }
  const issuer = httpUrl(params.get('issuer'))
  return { exchangeUrl: exchange.toString(), exchangeHost: exchange.host, ...(issuer && { issuerHost: issuer.host }) }
}
