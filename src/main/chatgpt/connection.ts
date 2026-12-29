import { safeStorage, shell } from 'electron'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { ChatGPTSession } from '../../shared/chatgpt'
import { writePrivateFile } from '../atomic-file'

const issuer = 'https://auth.openai.com'
export const responsesRoot = 'https://api.openai.com/v1'
const planScope = 'chatgpt.tokens.use.direct'
const initialClient = 'dynamic_agent_client'
const callbackPath = '/auth/callback'
const jwks = createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer))

interface Tokens {
  access: string
  refresh?: string
  id?: string
  expiresAt: number
}

interface Profile {
  client: string
  subject?: string
  account?: string
  tokens?: Tokens
}

export class ChatGPTConnection {
  private profile?: Profile
  private load?: Promise<void>
  private saved = false

  constructor(private readonly directory: string) {}

  private get profilePath() {
    return join(this.directory, 'chatgpt-session')
  }

  private async canSave() {
    return (
      (await safeStorage.isAsyncEncryptionAvailable()) &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
    )
  }

  private async loadProfile() {
    this.load ??= (async () => {
      try {
        if (!(await this.canSave())) return
        const encrypted = await readFile(this.profilePath)
        const { result } = await safeStorage.decryptStringAsync(encrypted)
        this.profile = JSON.parse(result) as Profile
        this.saved = true
      } catch {
        // The reader remains usable if the keychain or saved connection is unavailable.
      }
    })()
    await this.load
  }

  private async saveProfile(profile: Profile) {
    this.profile = profile
    this.saved = false
    try {
      if (await this.canSave()) {
        const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(profile))
        await writePrivateFile(this.profilePath, encrypted)
        this.saved = true
      }
    } catch {
      // Keep this connection available in memory if protected storage fails.
    }
  }

  async session(): Promise<ChatGPTSession> {
    await this.loadProfile()
    return {
      account: this.profile?.account,
      planEnabled: Boolean(this.profile?.tokens?.access),
      saved: this.saved,
    }
  }

  async connect(signal: AbortSignal) {
    await this.loadProfile()
    const current = this.profile
    const hostPath = join(this.directory, 'chatgpt-host')
    let hostId = await readFile(hostPath, 'utf8').catch((reason: NodeJS.ErrnoException) => {
      if (reason.code !== 'ENOENT') throw reason
      return ''
    })
    if (!hostId) {
      hostId = 'urn:uuid:' + randomUUID()
      await writePrivateFile(hostPath, hostId)
    }
    signal.throwIfAborted()

    const nonce = randomBytes(32).toString('base64url')
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const client = current?.client ?? initialClient
    const authorization = new URL('/api/accounts/authorize', issuer)
    authorization.search = new URLSearchParams({
      client_id: client,
      response_type: 'code',
      scope: 'openid profile email offline_access resource.invoke ' + planScope,
      resource: responsesRoot,
      ext_agent_host_id: hostId,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString()
    if (client === initialClient) authorization.searchParams.set('agent_name_hint', 'Margin PDF')
    if (current?.account && !current.tokens) authorization.searchParams.set('prompt', 'consent')
    if (current?.tokens?.id) authorization.searchParams.set('id_token_hint', current.tokens.id)

    const { code, issuedClient, redirectUri } = await authorize(
      authorization,
      client,
      state,
      signal,
    )
    if (!current) await this.saveProfile({ client: issuedClient })
    const grant = await requestToken(
      {
        grant_type: 'authorization_code',
        client_id: issuedClient,
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
        resource: responsesRoot,
      },
      signal,
    )
    const verified = await jwtVerify(grant.id_token, jwks, {
      issuer,
      audience: issuedClient,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'nonce'],
    }).catch(() => {
      throw new Error('ChatGPT did not return a verifiable sign-in. Try connecting again.')
    })
    if (
      verified.payload.nonce !== nonce ||
      (current?.subject && verified.payload.sub !== current.subject)
    )
      throw new Error('ChatGPT returned a sign-in for a different connection.')
    signal.throwIfAborted()
    const tokens = hasPlan(grant) ? parseTokens(grant) : undefined
    await this.saveProfile({
      client: issuedClient,
      subject: verified.payload.sub,
      account: typeof verified.payload.email === 'string' ? verified.payload.email : 'ChatGPT',
      tokens,
    })
    return this.session()
  }

  async accessToken(signal: AbortSignal) {
    await this.loadProfile()
    const profile = this.profile
    const tokens = profile?.tokens
    if (!profile || !tokens) throw new Error('Connect an eligible ChatGPT plan to send a question.')
    if (tokens.expiresAt > Date.now() + 30_000) return tokens.access
    if (!tokens.refresh) {
      await this.saveProfile({ ...profile, tokens: undefined })
      throw new Error('Your ChatGPT session expired. Connect again to continue.')
    }
    try {
      // Let a token rotation finish even if the question is stopped while refresh is in flight.
      const grant = await requestToken(
        {
          grant_type: 'refresh_token',
          client_id: profile.client,
          refresh_token: tokens.refresh,
          resource: responsesRoot,
        },
        AbortSignal.timeout(20_000),
      )
      if (!hasPlan(grant) || !grant.refresh_token) throw new InactiveGrant()
      const refreshed = parseTokens(grant, tokens.id)
      await this.saveProfile({ ...profile, tokens: refreshed })
      signal.throwIfAborted()
      return refreshed.access
    } catch (reason) {
      if (!(reason instanceof InactiveGrant)) throw reason
      await this.saveProfile({ ...profile, tokens: undefined })
      throw new Error('Your ChatGPT plan connection expired. Connect again to continue.')
    }
  }

  async disconnect() {
    await this.loadProfile()
    const profile = this.profile
    await rm(this.profilePath, { force: true })
    this.profile = undefined
    this.saved = false
    if (!profile?.tokens?.refresh) return true
    try {
      const response = await fetch(issuer + '/api/accounts/oauth/revoke', {
        method: 'POST',
        body: new URLSearchParams({
          token: profile.tokens.refresh,
          token_type_hint: 'refresh_token',
          client_id: profile.client,
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      })
      return response.ok
    } catch {
      return false
    }
  }
}

class InactiveGrant extends Error {}

interface Grant {
  access_token?: string
  refresh_token?: string
  id_token: string
  expires_in?: number
  scope?: string
  error?: string
}

const hasPlan = (grant: Grant) => grant.scope?.split(/\s+/).includes(planScope)

function parseTokens(grant: Grant, retainedId?: string): Tokens {
  if (
    typeof grant.access_token !== 'string' ||
    !grant.access_token ||
    typeof grant.expires_in !== 'number' ||
    !Number.isFinite(grant.expires_in) ||
    grant.expires_in <= 0
  )
    throw new Error('ChatGPT returned incomplete account credentials. Try connecting again.')
  return {
    access: grant.access_token,
    refresh: typeof grant.refresh_token === 'string' ? grant.refresh_token : undefined,
    id: retainedId ?? grant.id_token,
    expiresAt: Date.now() + grant.expires_in * 1_000,
  }
}

async function requestToken(parameters: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(issuer + '/api/accounts/oauth/token', {
    method: 'POST',
    body: new URLSearchParams(parameters),
    signal,
    redirect: 'error',
  })
  const body = (await response.json().catch(() => ({}))) as Grant
  if (!response.ok) {
    if (
      parameters.grant_type === 'refresh_token' &&
      [
        'invalid_grant',
        'invalid_refresh_token',
        'token_expired',
        'refresh_token_expired',
        'refresh_token_invalidated',
        'refresh_token_reused',
      ].includes(body.error ?? '')
    )
      throw new InactiveGrant()
    throw new Error('ChatGPT could not complete the account request. Try again.')
  }
  return body
}

async function authorize(url: URL, client: string, state: string, signal: AbortSignal) {
  let finish!: (value: { code: string; issuedClient: string }) => void
  let fail!: (reason: unknown) => void
  const result = new Promise<{ code: string; issuedClient: string }>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  // Cancellation can arrive while the system browser is still opening.
  void result.catch(() => {})
  const server = createServer((request, response) => {
    const callback = URL.parse(request.url ?? '/', 'http://127.0.0.1')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Type', 'text/plain; charset=utf-8')
    response.setHeader('Connection', 'close')
    if (
      request.method !== 'GET' ||
      !callback ||
      callback.origin !== 'http://127.0.0.1' ||
      callback.pathname !== callbackPath ||
      callback.searchParams.get('state') !== state
    ) {
      response.writeHead(400).end('This sign-in request is invalid.')
      return
    }
    const code = callback.searchParams.get('code')
    const returnedClient = callback.searchParams.get('client_id')
    const issuedClient = returnedClient ?? (client === initialClient ? '' : client)
    if (
      callback.searchParams.has('error') ||
      !code ||
      !issuedClient ||
      issuedClient === initialClient ||
      (client !== initialClient && issuedClient !== client)
    ) {
      response.writeHead(400).end('ChatGPT sign-in did not complete. Return to Margin PDF.')
      fail(new Error('ChatGPT sign-in did not complete. Try connecting again.'))
      return
    }
    response.end('Sign-in received. Return to Margin PDF to continue.')
    finish({ code, issuedClient })
  })
  const cancel = () => fail(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening', { signal })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Could not start ChatGPT sign-in.')
    const redirectUri = 'http://127.0.0.1:' + address.port + callbackPath
    url.searchParams.set('redirect_uri', redirectUri)
    await shell.openExternal(url.href)
    return { ...(await result), redirectUri }
  } finally {
    signal.removeEventListener('abort', cancel)
    server.close()
  }
}
