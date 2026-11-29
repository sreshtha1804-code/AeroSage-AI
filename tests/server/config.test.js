import { spawn } from 'node:child_process';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { assertValidConfig, loadConfig, parseOrigins } from '../../server/config.js';
import { ConfigError } from '../../server/errors.js';
import { allowedOrigins, applySecurityMiddleware } from '../../server/middleware/security.js';
import { silentLogger, startApp } from './helpers.js';

describe('parseOrigins', () => {
  it('normalises case, trailing slashes and default ports, and removes duplicates', () => {
    expect(
      parseOrigins(
        ' https://App.Example.com/ , https://app.example.com:443, http://localhost:5173 ',
      ),
    ).toEqual({
      origins: ['https://app.example.com', 'http://localhost:5173'],
      invalid: [],
    });
  });
  it.each([
    ['*'],
    ['not a url'],
    ['ftp://files.example.com'],
    ['https://app.example.com/path'],
    ['https://app.example.com?x=1'],
    ['https://user:pw@app.example.com'],
    ['javascript:alert(1)'],
    ['null'],
  ])('reports %j as invalid instead of accepting it', (entry) => {
    expect(parseOrigins(`https://ok.example.com,${entry}`)).toEqual({
      origins: ['https://ok.example.com'],
      invalid: [entry],
    });
  });
  it('treats missing or empty values as "no origins"', () => {
    for (const value of [undefined, null, '', ' , ,'])
      expect(parseOrigins(value)).toEqual({ origins: [], invalid: [] });
  });
});

describe('production detection', () => {
  it.each([
    [{ NODE_ENV: 'production' }, true],
    [{ RENDER: 'true' }, true], // Render always sets this, even if NODE_ENV was never configured
    [{ NODE_ENV: 'development' }, false],
    [{ RENDER: 'false' }, false],
    [{}, false],
  ])('%j -> isProduction %s', (env, expected) => {
    expect(loadConfig(env).isProduction).toBe(expected);
  });
});

describe('assertValidConfig (fail closed)', () => {
  it('REJECTS production without CORS_ORIGIN, naming the variable and an example', () => {
    expect(() => assertValidConfig(loadConfig({ NODE_ENV: 'production' }))).toThrow(ConfigError);
    expect(() => assertValidConfig(loadConfig({ RENDER: 'true' }))).toThrow(
      /CORS_ORIGIN must be set in production/,
    );
  });
  it('rejects production when every entry is invalid (e.g. a wildcard)', () => {
    expect(() =>
      assertValidConfig(loadConfig({ NODE_ENV: 'production', CORS_ORIGIN: '*' })),
    ).toThrow(/"\*".*not a valid http\(s\) origin/s);
  });
  it('reports every problem at once, and invalid entries are rejected even in development', () => {
    const error = (() => {
      try {
        assertValidConfig(loadConfig({ CORS_ORIGIN: '*,https://a.com/x' }));
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.problems).toHaveLength(2);
  });
  it('accepts valid production configuration and permissive local development', () => {
    expect(() =>
      assertValidConfig(
        loadConfig({ NODE_ENV: 'production', CORS_ORIGIN: 'https://aerosageai-six.vercel.app' }),
      ),
    ).not.toThrow();
    expect(() => assertValidConfig(loadConfig({}))).not.toThrow();
  });
  it('the error message never echoes unrelated secrets from the environment', () => {
    const env = {
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'sekret-gemini',
      SUPABASE_SERVICE_KEY: 'sekret-supabase',
    };
    expect(() => assertValidConfig(loadConfig(env))).toThrow(
      expect.objectContaining({ message: expect.not.stringMatching(/sekret/) }),
    );
  });
});

describe('createApp enforces the configuration', () => {
  it('refuses to build an app for an unsafe production configuration', () => {
    expect(() =>
      createApp({ env: { NODE_ENV: 'production' }, logger: silentLogger(), serveStatic: false }),
    ).toThrow(ConfigError);
  });
});

describe('CORS behaviour at runtime', () => {
  let app;
  afterEach(async () => app && (await app.close()));

  it('local development (no origins, not production) stays open so the dev setup keeps working', async () => {
    app = await startApp({ env: {} });
    const res = await app.request('/api/health', { headers: { Origin: 'http://localhost:5173' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('production with configured origins allows only those origins', async () => {
    app = await startApp({
      env: { NODE_ENV: 'production', CORS_ORIGIN: 'https://aerosageai-six.vercel.app' },
    });
    const good = await app.request('/api/health', {
      headers: { Origin: 'https://aerosageai-six.vercel.app' },
    });
    const bad = await app.request('/api/health', { headers: { Origin: 'https://evil.example' } });
    const lookalike = await app.request('/api/health', {
      headers: { Origin: 'https://aerosageai-six.vercel.app.evil.example' },
    });
    expect(good.headers.get('access-control-allow-origin')).toBe(
      'https://aerosageai-six.vercel.app',
    );
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect(lookalike.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('preflight allows only the needed methods and headers', async () => {
    app = await startApp({
      env: { NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com' },
    });
    const res = await app.request('/api/family', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://app.example.com',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'x-device-id',
      },
    });
    expect(res.headers.get('access-control-allow-methods')).toBe('GET,POST,DELETE,OPTIONS');
    expect(res.headers.get('access-control-allow-headers')).toBe('Content-Type,X-Device-Id');
  });

  it('defence in depth: the middleware itself denies cross-origin access in production even if validation were bypassed', async () => {
    expect(allowedOrigins({ corsOrigins: [], isProduction: true })).toBe(false);
    expect(allowedOrigins({ corsOrigins: [], isProduction: false })).toBe(true);
    expect(allowedOrigins({ corsOrigins: ['https://a.com'], isProduction: true })).toEqual([
      'https://a.com',
    ]);

    const probe = express();
    applySecurityMiddleware(probe, { corsOrigins: [], isProduction: true, jsonBodyBytes: 1000 });
    probe.get('/x', (_req, res) => res.json({ ok: true }));
    const server = await new Promise((resolve) => {
      const s = probe.listen(0, '127.0.0.1', () => resolve(s));
    });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/x`, {
      headers: { Origin: 'https://anything.example' },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    await new Promise((resolve) => server.close(resolve));
  });
});

describe('real process startup (npm start behaviour)', () => {
  const entry = path.resolve(import.meta.dirname, '../../server/index.js');
  const run = (env, { waitFor, timeoutMs = 5000 } = {}) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [entry], {
        env: { PATH: process.env.PATH, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      const finish = (code) => {
        clearTimeout(timer);
        child.kill();
        resolve({ code, output });
      };
      const timer = setTimeout(() => finish('timeout'), timeoutMs);
      const collect = (chunk) => {
        output += chunk;
        if (waitFor && output.includes(waitFor)) finish('running');
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      child.on('exit', (code) => finish(code));
    });

  it('exits with code 1 and a clear message in production without CORS_ORIGIN', async () => {
    const { code, output } = await run({ NODE_ENV: 'production', PORT: '18101' });
    expect(code).toBe(1);
    expect(output).toMatch(/CORS_ORIGIN must be set in production/);
    expect(output).not.toMatch(/listening/);
  });

  it('also fails on Render (RENDER=true) when NODE_ENV was never set', async () => {
    const { code } = await run({ RENDER: 'true', PORT: '18102' });
    expect(code).toBe(1);
  });

  it('starts normally in production when CORS_ORIGIN is set, and logs the allowed origin', async () => {
    const { code, output } = await run(
      { NODE_ENV: 'production', CORS_ORIGIN: 'https://aerosageai-six.vercel.app', PORT: '18103' },
      { waitFor: 'CORS allowed origins' },
    );
    expect(code).toBe('running');
    expect(output).toMatch(/listening on port 18103/);
    expect(output).toMatch(/CORS allowed origins: https:\/\/aerosageai-six\.vercel\.app/);
  });

  it('still starts in local development without CORS_ORIGIN', async () => {
    const { code, output } = await run({ PORT: '18104' }, { waitFor: 'development only' });
    expect(code).toBe('running');
    expect(output).toMatch(/open to all origins \(development only\)/);
  });
});
