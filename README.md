![Logo](admin/volvo.png)

# ioBroker.volvo-cars

[![NPM version](https://img.shields.io/npm/v/iobroker.volvo-cars.svg)](https://www.npmjs.com/package/iobroker.volvo-cars)
[![Downloads](https://img.shields.io/npm/dm/iobroker.volvo-cars.svg)](https://www.npmjs.com/package/iobroker.volvo-cars)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> [Deutsche Dokumentation](docs/de/README.md)

Connects Volvo vehicles to ioBroker using the official **[Volvo Cars API](https://developer.volvocars.com/)** with **Keycloak OAuth2 + PKCE (`S256`)**, **`state` CSRF protection**, and a **customizable HTTPS callback URI** (plus manual callback URL fallback).

## Why this adapter? (Official Keycloak OAuth2 + PKCE)

Volvo Cars is migrating all API applications from the legacy Volvo ID system (`volvoid.eu.volvocars.com` / `dc-...` clients, shut down after **January 31, 2027**) to **Keycloak** (`auth.volvocars.com`) with mandatory **OAuth2 Authorization Code Flow + PKCE (`S256`)** and refresh token rotation.

Unlike `ioBroker.volvo` (which signs in using your Volvo ID email, password, and email OTP), **`ioBroker.volvo-cars` is built natively for the official Volvo Developer Portal Keycloak OAuth2 + PKCE flow** using your own published application (`vid-dc-...`):
- **No Volvo ID password stored** in ioBroker — authentication happens exclusively on Volvo's official Keycloak login page.
- **Granular scope control** — enable only the exact API scopes you want (e.g. leave `conve:unlock` or `conve:honk_flash` disabled).
- **Future-proof for Volvo's Keycloak IAM** — full PKCE (`S256`), `state` CSRF validation, refresh token rotation, and Energy API v2 support.

## Features

- **Keycloak OAuth2 + PKCE (`S256`)**: Compatible with new Volvo `vid-dc-...` client IDs (legacy PingFederate `dc-...` expires after January 31, 2027).
- **CSRF protection (`state`)**: Every authorization request generates and validates a random `state` parameter.
- **Customizable HTTPS callback URI**: Configure Redirect URI, local listener port, bind address, and ioBroker certificates (`system.certificates` / Let's Encrypt collection), with a built-in manual callback URL fallback.
- **Volvo Portal scope layout**: 1:1 mirror of the 4 Volvo Developer Portal API sections (`Connected Vehicle API`, `Energy API`, `Energy Device API`, `Location API`) in a 2-column layout (plus required `openid` base scope).
- **Vehicle telemetry & commands**: Location, odometer, fuel level & remaining tank range (`statistics`), EV/PHEV battery & charging status (`Energy API v2`), vehicle info (`vehicles/{vin}`), service hours (`diagnostics`), doors, windows, lock, engine, tyres, and remote commands.

## Prerequisites

### 1. Link your Volvo ID and vehicle

- Your vehicle must be linked to your **Volvo ID** in the official **Volvo Cars app**.
- Use the same email / **Volvo ID** to sign in to the [Volvo Cars Developer Portal](https://developer.volvocars.com/).
- Verify that your vehicle is linked and visible in your Developer Portal account.
- *Optional for GPS tracking (`location:read`):* enable **Location Sharing** in the Volvo Cars app.

### 2. Create and publish an API application

1. Create and **publish** a new application on the [Volvo Cars Developer Portal](https://developer.volvocars.com/account/).
2. Save the generated credentials:
   - **Client ID** (prefix `vid-dc-...`)
   - **Client Secret** *(shown only once — store it securely!)*
   - **VCC API Key**
3. Register a **Redirect URI (Callback URL)**:
   - **Purpose:** After logging in at Volvo, your browser redirects back to this URL with a one-time `Authorization Code` (and `state`) so the adapter can automatically exchange it for access and refresh tokens.
   - **Target:** Must point to your **ioBroker system** — either directly to this adapter's HTTPS callback server (e.g. `https://your-iobroker.example.com:3456/callback`) or to a reverse proxy forwarding to the adapter's local callback port.
   - **Volvo requirements:** **`https://` is mandatory** and **`localhost` is no longer allowed by Volvo** (requires a domain/subdomain, e.g. via DynDNS). If your ioBroker system is not reachable via HTTPS, you can still register an `https://` domain and paste the resulting redirect URL from your browser address bar into the **Manual callback URL (fallback)** field.
4. Select the API **scopes** and match the exact same checkboxes in the adapter's **Scopes (Volvo Portal)** tab.
   - *Note:* Keycloak rejects the login with `invalid_scope` if any requested scope is not enabled on your application.

### 3. VIN (optional)

- The **17-character VIN** (e.g. `YV1...`) is **automatically discovered** via the Volvo API after authentication.
- You only need to enter it manually if multiple vehicles are linked to your Volvo ID or you want to select a specific vehicle.

## Configuration

### Tab: Configuration

| Setting | Default | Description |
| --- | --- | --- |
| **Client ID** | – | Client ID from the Volvo Developer Portal (e.g. `vid-dc-...`) |
| **Client Secret** | – | Client Secret from the Volvo Developer Portal (encrypted) |
| **VCC API Key** | – | VCC API Key from the Volvo Developer Portal (encrypted) |
| **VIN** *(optional)* | – | 17-character VIN. Leave empty to auto-detect the first linked vehicle. |
| **Redirect URI (Callback URL)** | `https://your-iobroker.example.com:3456/callback` | Exact callback URI registered in the Developer Portal pointing to your ioBroker system (`https://` required; `localhost` not allowed by Volvo) |
| **Local callback port** | `3456` | Port the local HTTP/HTTPS callback server listens on (may differ from Redirect URI port behind a reverse proxy) |
| **Bind address** | `0.0.0.0` | `0.0.0.0` for LAN access, `127.0.0.1` for local only |
| **Use HTTPS for callback server** | `true` | Uses ioBroker certificates (`system.certificates` / Let's Encrypt collection); disable when a reverse proxy terminates HTTPS |
| **Start OAuth login (open in new tab)** | Button | Starts the callback server without restarting, opens Volvo ID login directly in a new browser tab, and shows the URL below to copy (and in logs) |
| **Start OAuth flow on save** | `false` | Starts the callback server on save and also shows the login URL in the Admin UI (with copy icon) and in logs |
| **OAuth Login URL** | *(read-only)* | Displays the active login URL with a copy-to-clipboard icon (not persisted to config) |
| **Manual callback URL (fallback)** | – | Paste the full redirect URL (`https://...?state=...&code=...`) from your browser if automatic callback fails |
| **Update interval (seconds)** | `300` | Poll interval (`60`–`3600` s, clamped server-side). Recommended `300` s (~288 cycles/day within Volvo's 10,000 requests/day limit) |

### Tab: Scopes (Volvo Portal)

Mirrors the 4 sections of the Volvo Developer Portal in a 2-column layout:
- **Connected Vehicle API** (`conve:*` — 24 scopes)
- **Energy API** (`energy:capability:read`, `energy:state:read`)
- **Energy Device API** (`energy_device:*` — 4 scopes)
- **Location API** (`location:read`)
- plus required `openid` base scope (always enabled).

Defaults match the recommended template: all checked except `conve:honk_flash`, `conve:unlock`, `energy_device:user_id_token:readwrite`, `energy_device:wallbox:write`, and `energy_device:wallbox:control`.

## OAuth2 Authentication & Session Lifetime

### Automatic callback (HTTPS / reverse proxy)
1. Save credentials, Redirect URI, certificate selection (or disable HTTPS behind a reverse proxy), scopes, and optionally VIN.
2. Click **Start OAuth login (open in new tab)** (no restart required) — *or* enable **Start OAuth flow on save** and save.
3. The Volvo ID login page opens in a new browser tab automatically. If a popup blocker prevents it, copy the URL from the **OAuth Login URL** field below (copy-to-clipboard icon) or from the ioBroker log.
4. Sign in with your **Volvo ID** and **check "Remember me"**.

### Manual callback URL fallback
1. Follow steps 1–4 above.
2. If your browser displays a connection or certificate error after redirecting to `https://...`, copy the **entire URL from the browser address bar** (`https://...?state=...&code=...`).
3. Paste it into **Manual callback URL (fallback)** on the **Configuration** tab and save.
4. The adapter verifies `state`, exchanges the code using the stored PKCE verifier (`pending-oauth.json`, 15 min TTL, mode `0600`), stores tokens, and clears the field automatically.

| Session type | Idle timeout | Maximum lifetime |
| --- | --- | --- |
| Default (without "Remember me") | 60 minutes | 12 hours |
| **With "Remember me"** | **90 days** | **180 days** |

Refresh token rotation is enabled by default on Keycloak; the adapter persists every newly issued `refresh_token` automatically.

## Object Structure (`volvo-cars.0`)

```text
volvo-cars.0
├── info
│   ├── connection (boolean)
│   └── api_requests (number)
└── {VIN}
    ├── info (model, modelYear, vin)
    ├── location (latitude, longitude, heading, timestamp)
    ├── odometer (value, timestamp)
    ├── tyres (frontLeft, frontRight, rearLeft, rearRight + timestamps)
    ├── fuel (amount, amountLevel, distanceToEmpty)
    ├── battery (chargeLevel, distanceToEmpty, timeToFullyCharged, isCharging,
    │            chargerConnectionStatus, chargingStatus, targetChargeLevel)
    ├── doors (frontLeft, frontRight, rearLeft, rearRight, hood, tailgate)
    ├── windows (frontLeft, frontRight, rearLeft, rearRight)
    ├── lock (status)
    ├── engine (status, hoursToService)
    └── commands (lock, climatizationStart, climatizationStop, flash,
                  honk, honkAndFlash, engineStart, engineStop)  [read: false, write: true]
```

## API Endpoints

- **Authorization (Keycloak):** `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth`
- **Token (Keycloak):** `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token` (`client_secret_basic`)
- **Connected Vehicle API:** `https://api.volvocars.com/connected-vehicle/v2`
- **Energy API v2:** `https://api.volvocars.com/energy/v2`
- **Location API:** `https://api.volvocars.com/location`

## Troubleshooting

- **`invalid_scope` during login:** Selected scopes in the **Scopes (Volvo Portal)** tab do not match the scopes configured for your app in the Volvo Developer Portal.
- **Browser error on HTTPS callback:** Select a valid certificate under *System Settings → Certificates* and in the *Configuration* tab, or paste the redirect URL into **Manual callback URL (fallback)**.
- **`404` on Energy API v2:** Normal for pure ICE vehicles without EV/PHEV support (logged at `debug` level only).
- **Expired token (`400`/`401` on refresh):** Re-authenticate and make sure to check **"Remember me"** on the Volvo ID login page.

## Development

```bash
npm run lint
npm test
```

### Pre-Release Check

Once the GitHub repository is public, run the official ioBroker repository checker before submitting to `ioBroker.repositories`:

```bash
npx @iobroker/repochecker superflip1/ioBroker.volvo-cars
```

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### 0.3.0 (2026-12-30)
* Opened the Volvo ID OAuth2 login page directly in a new browser tab when clicking **Start OAuth login (open in new tab)** (`openUrl: true`, `window: "_blank"`)
* Kept the read-only copy-to-clipboard **OAuth Login URL** field and log output as fallback (e.g. if a browser popup blocker intervenes)
* Fixed `redis get ... info.api_requests, error - Connection is closed.` warning during adapter shutdown/restart via `isUnloading` guards, direct `setStateAsync`, and awaited `onUnload` cleanup

### 0.2.7 (2026-12-30)
* Displayed the generated Volvo OAuth2 login URL directly in the Admin UI with a built-in copy-to-clipboard button (in addition to logs)
* Added a 1-click **Start OAuth login (show URL)** button (`sendTo`, no adapter restart required) and automatic display after saving with `startOAuth` (`defaultSendTo`)
* Enabled `common.messagebox` and improved `OAuthServer.stop()` timeout cleanup

### 0.2.6 (2026-12-30)
* Updated adapter display title (`titleLang`) to `Volvo Cars (OAuth2)` to clearly distinguish it from `ioBroker.volvo`
* Added a dedicated section in `README.md` and `docs/de/README.md` explaining Volvo's official Keycloak OAuth2 + PKCE migration and differences from `ioBroker.volvo`

### 0.2.5 (2026-12-30)
* Fixed `401 UNAUTHORIZED` after restarts by encrypting `accessToken` and `refreshToken` via `this.encrypt()` before persisting to `encryptedNative` config
* Added automatic single-retry token refresh on HTTP `401` in `apiRequest()` and early abort in `updateVehicleData()` to prevent cascading `401` log spam

### 0.2.4 (2026-12-30)
* Removed `macos-latest` from the GitHub Actions CI matrix (testing `ubuntu-latest` and `windows-latest` on Node.js 22/24/26 per `@iobroker/repochecker`) to avoid GitHub macOS arm64 runner queue outages
* Cleaned up unpublished pre-npm entries from `io-package.json` `common.news` (`[W2004]`)

### 0.2.3 (2026-12-30)
* Added `test/integration.js` and `test:integration` script for `@iobroker/testing` CI runs
* Updated GitHub Actions `deploy` job to Node.js 24 for npm Trusted Publishing (`[E3022]`)
* Marked technical Volvo API scope labels with `noTranslation: true` in `admin/jsonConfig.json` (`[E5606]`)

### 0.2.2 (2026-12-30)
* Prepared for official ioBroker publication (`encryptedNative`, `read: false` for command buttons, 11-language i18n, English `README.md` + German `docs/de/README.md`, GitHub Actions `test-and-release.yml`, and release script config)
* Replaced `localhost` callback example with `https://your-iobroker.example.com:3456/callback` (port `3456`)

### 0.2.1 (2026-12-30)
* Fixed infinite adapter restart loop when starting OAuth by storing temporary PKCE verifier & `state` in the instance data directory (`pending-oauth.json`, mode `0600`, 15 min TTL) instead of mutating `system.adapter.*.native`
* Combined token persistence and OAuth flag reset (`startOAuth: false`, `manualCallbackUrl: ''`) into a single atomic `extendForeignObjectAsync` call

### 0.2.0 (2026-12-30)
* Hardened security: strict `state.val === true` check + 5s cooldown + `finally` reset on vehicle commands, removed token/GPS/code logging & HTML echo, escaped HTML, 15s HTTP timeouts, single-flight token refresh lock, and HTTP 429 backoff
* Improved performance & lifecycle: async TLS cert loading, `setStateChangedAsync` telemetry writes, overlap guard (`isUpdating`), managed timer cleanup in `onUnload()`, central `CONFIG` constants
* Fixed `discoverVehicles()` for Connected Vehicle API v2 object array (`[{ vin }]`) + VIN validation (`normalizeVin`)
* Populated `{VIN}.info.*` once at startup, `{VIN}.fuel.distanceToEmpty` (`statistics`), and `{VIN}.engine.hoursToService` (`diagnostics`)
* Cleanup: removed unused `lib/volvo-api.js`, legacy markdown drafts, unused `onMessage`/`testPing` handlers, and unused unit settings; merged UI into 2 tabs; added `.gitattributes` and ESLint

### 0.1.1 (2026-12-30)
* Added HTTPS support in `OAuthServer` using ioBroker certificates (`system.certificates` / Let's Encrypt collections)
* Added manual Callback-URL fallback (`manualCallbackUrl`)
* Migrated `updateBattery()` to Volvo Energy API v2 (`/energy/v2/vehicles/{vin}/state`)

### 0.1.0 (2026-12-30)
* Initial release of `iobroker.volvo-cars` with Keycloak OAuth2 + PKCE (`S256`), `state` CSRF validation, customizable callback URI, and Volvo Developer Portal scope structure

## License

MIT License

Copyright (c) 2026 superflip1 <github@stadler.priv.at>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
