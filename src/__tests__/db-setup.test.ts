import { describe, it, expect } from 'vitest';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  answers,
  deploymentProblem,
  envNames,
  localDeploymentFor,
  parseEnv,
  signingKeys,
  withEnvLine,
} from '../../templates/backend/convex-scripts/db-setup.mjs';

// The helpers of the generated app's `npm run db:setup`. The script itself is
// run end to end against a real local backend by hand (MON-784); these pin
// the decisions it makes before it touches anything.

describe('parseEnv', () => {
  it('reads NAME=value lines, unquoting values and skipping the rest', () => {
    const env = parseEnv(
      [
        '# AUTO-GENERATED from .env.d/*.env',
        'CONVEX_DEPLOYMENT=anonymous:anonymous-shop',
        '',
        'export NEXT_PUBLIC_CONVEX_URL="http://127.0.0.1:3210"',
        "SITE='http://localhost:4200'",
        'not a line',
      ].join('\n'),
    );
    expect([...env]).toEqual([
      ['CONVEX_DEPLOYMENT', 'anonymous:anonymous-shop'],
      ['NEXT_PUBLIC_CONVEX_URL', 'http://127.0.0.1:3210'],
      ['SITE', 'http://localhost:4200'],
    ]);
  });
});

describe('deploymentProblem', () => {
  it('lets a local deployment, or none yet, through', () => {
    expect(deploymentProblem(new Map())).toBeNull();
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', 'anonymous:anonymous-shop']]))).toBeNull();
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', 'local:local-ada-shop']]))).toBeNull();
  });

  // Keys, a log-only mailer and seeding, set on a real deployment, would be a
  // change to what its users rely on.
  it('refuses a cloud or self-hosted deployment', () => {
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', 'dev:happy-otter-123']]))).toMatch(/cloud deployment/);
    expect(deploymentProblem(new Map([['CONVEX_SELF_HOSTED_URL', 'https://db.example.com']]))).toMatch(/CONVEX_SELF_HOSTED_URL is set/);
    expect(deploymentProblem(new Map([['CONVEX_DEPLOY_KEY', 'prod:x|y']]))).toMatch(/CONVEX_DEPLOY_KEY is set/);
  });
});

describe('localDeploymentFor', () => {
  it('names the deployment the way `convex dev` names one without an account', () => {
    expect(localDeploymentFor('shop')).toBe('anonymous:anonymous-shop');
    expect(localDeploymentFor('@acme/Shop_App')).toBe('anonymous:anonymous-shop-app');
    expect(localDeploymentFor(undefined)).toBe('anonymous:anonymous-app');
  });
});

describe('signingKeys', () => {
  it('makes an RS256 pair in the form @convex-dev/auth reads', () => {
    const { JWT_PRIVATE_KEY, JWKS } = signingKeys();
    // One line, as the library's own setup writes it; it puts the newlines back.
    expect(JWT_PRIVATE_KEY).not.toContain('\n');
    expect(JWT_PRIVATE_KEY).toMatch(/^-----BEGIN PRIVATE KEY----- .+ -----END PRIVATE KEY-----$/);
    const jwks = JSON.parse(JWKS) as { keys: Array<Record<string, string>> };
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ use: 'sig', kty: 'RSA', e: 'AQAB' });

    // The public key verifies what the private one signs. The library reads
    // the key with jose's importPKCS8, which drops the whitespace in the body.
    const body = JWT_PRIVATE_KEY.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
    const privateKey = createPrivateKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'pkcs8' });
    const publicKey = createPublicKey({ key: jwks.keys[0], format: 'jwk' });
    const signature = sign('sha256', Buffer.from('token'), privateKey);
    expect(verify('sha256', Buffer.from('token'), publicKey, signature)).toBe(true);
  });
});

describe('envNames', () => {
  it('reads the names whether the listing shows values or only names', () => {
    expect([...envNames('JWKS={"keys":[]}\nSITE_URL=http://localhost:4200\n')]).toEqual(['JWKS', 'SITE_URL']);
    expect([...envNames('JWKS\nSITE_URL\nListed names only because an AI agent appears to be running this command.\n')]).toEqual([
      'JWKS',
      'SITE_URL',
    ]);
  });
});

describe('withEnvLine', () => {
  it('replaces the line that sets a name, or appends one', () => {
    expect(withEnvLine('A=1\nB=2\n', 'A', '3')).toBe('A=3\nB=2\n');
    expect(withEnvLine('A=1', 'B', '2')).toBe('A=1\nB=2\n');
    expect(withEnvLine('', 'B', '2')).toBe('B=2\n');
    // A value is written as given, `$` and all.
    expect(withEnvLine('A=1\n', 'A', 'x$&y')).toBe('A=x$&y\n');
  });
});

describe('answers', () => {
  it('is true for a backend that answers /version, and false when nothing listens', async () => {
    const server = createServer((req, res) => {
      res.writeHead(req.url === '/version' ? 200 : 404).end('unknown');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    try {
      expect(await answers(`http://127.0.0.1:${port}`)).toBe(true);
    } finally {
      await new Promise((done) => server.close(done));
    }
    expect(await answers(`http://127.0.0.1:${port}`)).toBe(false);
  });
});
