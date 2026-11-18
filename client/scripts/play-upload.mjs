#!/usr/bin/env node
// Upload an Android App Bundle to a Google Play testing track.
//
//   node scripts/play-upload.mjs --check
//   node scripts/play-upload.mjs path/to/app-release.aab [--track internal]
//        [--status completed|draft] [--notes "What's new"] [--name "1.2.5 (2)"]
//
// Uses the Google Play Developer API with a service account. No npm
// dependencies on purpose: node_modules in this iCloud-synced repo gets
// evicted, and an upload script should keep working when that happens.
//
// The key lives next to the upload keystore, outside the repository:
//   ~/Documents/LaChart/android-signing/play-service-account.json
// or wherever PLAY_SERVICE_ACCOUNT points.
//
// Testers: the API cannot add single email addresses to the internal track's
// tester list; that list is managed in Play Console. It can only set Google
// Groups (see --testers-group), which is the way to add testers from here.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PACKAGE = 'com.lachart.app';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
const UPLOAD_API = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`;
const DEFAULT_KEY = path.join(os.homedir(), 'Documents/LaChart/android-signing/play-service-account.json');

export function parseArgs(argv) {
  const opts = { track: 'internal', status: 'completed', notes: null, name: null, check: false, aab: null, testersGroup: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--check') opts.check = true;
    else if (a === '--track') opts.track = next();
    else if (a === '--status') opts.status = next();
    else if (a === '--notes') opts.notes = next();
    else if (a === '--name') opts.name = next();
    else if (a === '--testers-group') opts.testersGroup = next();
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else opts.aab = a;
  }
  if (!['completed', 'draft'].includes(opts.status)) throw new Error('--status must be completed or draft');
  if (!opts.check && !opts.aab && !opts.testersGroup) throw new Error('Give an .aab path, --testers-group, or --check');
  return opts;
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export function signJwt(key, now = Math.floor(Date.now() / 1000)) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: key.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(key.private_key);
  return `${unsigned}.${b64url(sig)}`;
}

function loadKey() {
  const file = process.env.PLAY_SERVICE_ACCOUNT || DEFAULT_KEY;
  if (!fs.existsSync(file)) {
    throw new Error(`No service-account key at ${file}. See docs/android-play-upload.md.`);
  }
  const key = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!key.client_email || !key.private_key) throw new Error(`${file} is not a service-account JSON key`);
  return key;
}

async function getToken(key) {
  const res = await fetch(key.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signJwt(key) }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Token request failed: ${body.error_description || body.error || res.status}`);
  return body.access_token;
}

function client(token) {
  return async (method, url, { json, body, headers } = {}) => {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json ? JSON.stringify(json) : body,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const msg = data.error?.message || text || res.status;
      const err = new Error(`${method} ${url.replace(API, '').replace(UPLOAD_API, '')} → ${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
    return data;
  };
}

function hint(err) {
  const m = String(err.message);
  if (/Billing Library/i.test(m)) return 'A plugin pulls in an old Play Billing Library. Keep store plugins out of android.includePlugins in capacitor.config.json.';
  if (/caller does not have permission/i.test(m)) {
    return 'The service account has no access to this app. In Play Console → Users and permissions, invite its email and give it release rights for LaChart.';
  }
  if (/draft app/i.test(m)) return 'The app has never been published, so Play only accepts draft releases. Run again with --status draft, then roll it out in Play Console.';
  if (/version code .* already been used/i.test(m)) return 'Raise versionCode in client/android/app/build.gradle and rebuild.';
  if (/API has not been used|is disabled/i.test(m)) return 'Enable "Google Play Android Developer API" in the service account\'s Google Cloud project.';
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const key = loadKey();
  const call = client(await getToken(key));
  console.log(`Signed in as ${key.client_email}`);

  const edit = await call('POST', `${API}/edits`, { json: {} });
  const E = `${API}/edits/${edit.id}`;
  try {
    if (opts.check) {
      const { tracks = [] } = await call('GET', `${E}/tracks`);
      for (const t of tracks) {
        const rel = (t.releases || []).map((r) => `${r.name || '?'} [${r.status}] codes ${(r.versionCodes || []).join(',')}`);
        console.log(`  ${t.track}: ${rel.join(' | ') || 'no releases'}`);
      }
      await call('DELETE', E);
      console.log('Access OK.');
      return;
    }

    if (opts.aab) {
      const file = path.resolve(opts.aab);
      const data = fs.readFileSync(file);
      console.log(`Uploading ${path.basename(file)} (${(data.length / 1e6).toFixed(1)} MB)…`);
      const bundle = await call('POST', `${UPLOAD_API}/edits/${edit.id}/bundles?uploadType=media`, {
        body: data,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      console.log(`  versionCode ${bundle.versionCode}`);

      const release = { versionCodes: [String(bundle.versionCode)], status: opts.status };
      if (opts.name) release.name = opts.name;
      if (opts.notes) release.releaseNotes = [{ language: 'en-US', text: opts.notes }];
      await call('PUT', `${E}/tracks/${opts.track}`, { json: { track: opts.track, releases: [release] } });
      console.log(`  ${opts.track} track → ${opts.status}`);
    }

    if (opts.testersGroup) {
      await call('PUT', `${E}/testers/${opts.track}`, { json: { googleGroups: [opts.testersGroup] } });
      console.log(`  testers on ${opts.track}: ${opts.testersGroup}`);
    }

    await call('POST', `${E}:commit`);
    console.log('Committed.');
  } catch (err) {
    await call('DELETE', E).catch(() => {});
    throw err;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    const h = hint(err);
    if (h) console.error(`→ ${h}`);
    process.exit(1);
  });
}
