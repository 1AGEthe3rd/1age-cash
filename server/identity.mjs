// Shared 1AGE identity boundary: verify access tokens, never browser handles.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { isSafeOwner } from './policy.mjs';

function httpsEndpoint(value, name) {
  let url;
  try { url = new URL(value); } catch { throw Error(name + ' must be an absolute HTTPS URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw Error(name + ' must be HTTPS without credentials or fragments');
  return url;
}

export function identityConfig(env) {
  const issuer = env.AUTH_ISSUER;
  const audience = env.AUTH_AUDIENCE;
  const jwksUrl = env.AUTH_JWKS_URL;
  httpsEndpoint(issuer, 'AUTH_ISSUER');
  httpsEndpoint(jwksUrl, 'AUTH_JWKS_URL');
  if (new URL(issuer).search) throw Error('AUTH_ISSUER cannot contain a query');
  if (typeof audience !== 'string' || !audience.trim() || audience !== audience.trim())
    throw Error('AUTH_AUDIENCE must be the dedicated Cash API audience');
  return { issuer, audience, jwksUrl, browserClient: env.AUTH_BROWSER_CLIENT_ID || null };
}

function parseScopeClaim(value) {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value !== 'string') throw Error('Invalid OAuth scope claim');
  const scopes = value.split(' ').filter(Boolean);
  if (scopes.some(scope => !/^[a-z][a-z0-9:_-]{0,63}$/i.test(scope)))
    throw Error('Invalid OAuth scope claim');
  return [...new Set(scopes)];
}

export function hasScope(identity, requiredScope) {
  if (typeof requiredScope !== 'string' ||
      !/^[a-z][a-z0-9:_-]{0,63}$/i.test(requiredScope)) return false;
  return Array.isArray(identity?.scopes) && identity.scopes.includes(requiredScope);
}

export function createIdentityVerifier(config, key = createRemoteJWKSet(new URL(config.jwksUrl))) {
  return async token => {
    const { payload } = await jwtVerify(token, key, {
      issuer: config.issuer, audience: config.audience,
      algorithms: ['RS256', 'ES256'],
      requiredClaims: ['sub', 'iat', 'exp'],
      maxTokenAge: '15m', clockTolerance: 5
    });
    if (config.browserClient && (payload.azp !== config.browserClient || payload.typ !== 'Bearer'))
      throw Error('Expected Cash browser access token');
    if (!isSafeOwner(payload.sub) || /[\u0000-\u001f\u007f]/u.test(payload.sub))
      throw Error('Invalid token subject');
    if (!Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
        payload.exp <= payload.iat || payload.exp - payload.iat > 900)
      throw Error('Invalid access token lifetime');
    // Preserve the immutable account key. Names, email addresses and handles are not ownership proofs.
    return { ownerId: config.issuer + '#' + payload.sub, scopes: parseScopeClaim(payload.scope) };
  };
}
