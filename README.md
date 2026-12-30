# ioBroker.volvo-cars

![Logo](admin/volvo.png)

[![NPM version](https://img.shields.io/npm/v/iobroker.volvo-cars.svg)](https://www.npmjs.com/package/iobroker.volvo-cars)
[![Downloads](https://img.shields.io/npm/dm/iobroker.volvo-cars.svg)](https://www.npmjs.com/package/iobroker.volvo-cars)

## Volvo Cars API Adapter für ioBroker (Keycloak OAuth2 + PKCE)

Dieser Adapter bindet Volvo-Fahrzeuge über die offizielle **Volvo Cars API** mit der neuen **Keycloak-Authentifizierung** (`auth.volvocars.com`), verpflichtendem **PKCE (`S256`)**, **`state`-CSRF-Schutz** und **anpassbarer Callback-URI (HTTP/HTTPS + manueller Fallback)** an ioBroker an.

### Features

- **Keycloak OAuth2 + PKCE (`S256`)**: Kompatibel mit den neuen Volvo `vid-dc-...` Client-IDs (abgelöstes PingFederate/`dc-...` läuft nach dem 31. Januar 2027 aus).
- **CSRF-Schutz (`state`)**: Jede Authentifizierung generiert und prüft einen zufälligen `state`-Parameter.
- **Anpassbare Callback-URI (HTTPS & HTTP)**: Redirect URI, lokaler Listener-Port, Bind-Adresse und ioBroker-Zertifikate (`system.certificates` / Let's Encrypt Collection) sind frei konfigurierbar — inklusive manuellem Callback-URL-Fallback.
- **Volvo-Portal-kompatible Scopes**: Exakt 1:1 nach den 4 Gruppen im Volvo Developer Portal (`Connected Vehicle API`, `Energy API`, `Energy Device API`, `Location API`) im 2-Spalten-Layout aufgebaut (zuzüglich `openid` als Pflicht-Scope).
- **Fahrzeugdaten & Steuerung**: Position, Kilometerstand, Kraftstoffstand, Batteriestand & Ladestatus (Energy API v2), Türen, Fenster, Zentralverriegelung, Motorstatus, Reifenstatus und Fernbefehle (z.B. Verriegeln, Vorklimatisierung).

### Namenskonvention (npm / GitHub / ioBroker)

- **GitHub Repository:** `ioBroker.volvo-cars` (mit großem `B`)
- **npm Paketname (`package.json`):** `iobroker.volvo-cars` (komplett kleingeschrieben)
- **Interner Adapter-Name (`io-package.json` `common.name`):** `volvo-cars` (ohne Präfix)

---

### Voraussetzungen

#### 1. Volvo ID & Fahrzeug verknüpfen (inkl. VIN)

- Dein Fahrzeug muss in der offiziellen **Volvo Cars App** mit deiner **Volvo ID** verknüpft und aktiv verbunden sein.
- Verwende dieselbe E-Mail / **Volvo ID** für die Anmeldung im [Volvo Cars Developer Portal](https://developer.volvocars.com/).
- Prüfe im Developer Portal, dass dein Fahrzeug (inkl. **17-stelliger VIN**) unter deinem Account sichtbar/verknüpft ist.
- *Optional für GPS-Tracking (`location:read`):* **Location-Sharing** in der Volvo Cars App aktivieren.

#### 2. Neue API Application anlegen & publizieren

1. Im [Volvo Cars Developer Portal](https://developer.volvocars.com/account/) eine neue API Application erstellen und **publizieren**.
2. Du erhältst:
   - **Client ID** (Format `vid-dc-...`)
   - **Client Secret** *(wird nur einmal angezeigt — sofort sicher speichern!)*
   - **VCC API Key**
3. **Redirect URI (Callback URL)** registrieren:
   - **Wofür ist der Callback da?** Nach dem Login bei Volvo leitet dein Browser den einmaligen `Authorization Code` (inkl. `state`) an diese URL zurück, damit der Adapter ihn automatisch gegen Access- und Refresh-Token tauschen kann.
   - **Wohin muss sie zeigen?** Auf dein **ioBroker-System** — entweder direkt auf den HTTPS-Callback-Server dieses Adapters (z.B. `https://dein-iobroker.example.com:3456/callback`) oder auf einen vorgeschalteten Reverse Proxy, der intern an den lokalen Callback-Port des ioBroker weiterleitet.
   - **Volvo-Vorgaben:** Es **muss `https://`** verwendet werden und **`localhost` ist seitens Volvo nicht mehr zulässig** (erfordert eine gültige Domain/Subdomain, z.B. über DynDNS). Falls dein ioBroker nicht direkt über HTTPS erreichbar ist, kannst du dennoch eine `https://`-Domain eintragen und die Redirect-URL aus der Browser-Adresszeile über den **Manuellen Callback-URL-Fallback** einfügen.
4. **Scopes** auswählen und exakt dieselben Häkchen später im Adapter-Tab **„Scopes (Volvo Portal)“** setzen.
   - *Hinweis:* Nicht in deiner App aktivierte Scopes lehnt Keycloak mit `invalid_scope` ab.

#### 3. VIN (optional)

- Die **17-stellige VIN** (z.B. `YV1...`) wird nach erfolgreicher Authentifizierung **automatisch über die Volvo API ermittelt** — du musst sie nur angeben, wenn mehrere Fahrzeuge mit deiner Volvo ID verknüpft sind oder du gezielt ein bestimmtes Fahrzeug auswählen möchtest.
- Bei Bedarf findest du die VIN im Fahrzeugschein / Zulassungsschein, hinter der Windschutzscheibe (unten links), in der Volvo Cars App oder direkt im Volvo Developer Portal bei deinem verknüpften Fahrzeug.

---

### Konfiguration im ioBroker Admin

#### Tab „Konfiguration“

| Parameter | Standard | Beschreibung |
|-----------|----------|--------------|
| **Client ID** | – | Client ID aus dem Volvo Developer Portal (z.B. `vid-dc-...`) |
| **Client Secret** | – | Client Secret aus dem Volvo Developer Portal |
| **VCC API Key** | – | VCC API Key aus dem Developer Portal |
| **VIN** *(optional)* | – | 17-stellige VIN (z.B. `YV1...`). Wenn leer, wird das erste verknüpfte Fahrzeug automatisch über `/vehicles` erkannt; bei mehreren Fahrzeugen hier gezielt eintragen. |
| **Redirect URI (Callback URL)** | `https://localhost:3000/callback` | Exakt die im Developer Portal eingetragene Callback-URI auf dein ioBroker-System (Volvo erfordert **`https://`**; **`localhost` ist nicht mehr zulässig** — z.B. `https://<deine-domain>:<port>/callback`) |
| **Lokaler Callback-Port** | `3000` | Port des lokalen HTTP/HTTPS-Servers (darf hinter einem Reverse Proxy vom Redirect-URI-Port abweichen) |
| **Bind-Adresse** | `0.0.0.0` | `0.0.0.0` für LAN-Zugriff, `127.0.0.1` nur lokal |
| **HTTPS für Callback-Server verwenden** | `true` | Nutzt ioBroker-Zertifikate (`system.certificates` / Let's Encrypt Collection); deaktivieren hinter einem Reverse Proxy |
| **OAuth-Flow starten** | `false` | Startet den Callback-Server und gibt den Login-Link in den Logs aus |
| **Manuelle Callback-URL (Fallback)** | – | Komplette Redirect-URL (`https://...?state=...&code=...`) aus der Browser-Adresszeile einfügen, falls der automatische Callback fehlschlägt |
| **Update-Intervall (Sekunden)** | `300` | Abfrageintervall (`60`–`3600` Sekunden, serverseitig geclampt). Bei `300` s entstehen ca. ~288 Zyklen/Tag (Volvo-Limit: 10.000 Requests/Tag). |

#### Tab „Scopes (Volvo Portal)“

- Bildet die 4 Portal-Bereiche im 2-Spalten-Layout ab:
  - **Connected Vehicle API** (`conve:*` — 24 Scopes)
  - **Energy API** (`energy:capability:read`, `energy:state:read`)
  - **Energy Device API** (`energy_device:*` — 4 Scopes)
  - **Location API** (`location:read`)
  - zuzüglich `openid` als Pflicht-Scope (deaktiviert/immer aktiv).
- **Standard-Auswahl** entspricht exakt der Portal-Vorlage: alle aktiviert außer `conve:honk_flash`, `conve:unlock`, `energy_device:user_id_token:readwrite`, `energy_device:wallbox:write` und `energy_device:wallbox:control`.

---

### OAuth2 Authentifizierung & Session-Laufzeit

#### Automatischer Callback (HTTPS / Reverse Proxy)
1. Zugangsdaten, Redirect URI, Zertifikat (oder `HTTPS` aus hinter einem Reverse Proxy) und Scopes (sowie optional **VIN**) speichern.
2. **„OAuth-Flow starten“** aktivieren und speichern.
3. Login-Link aus dem ioBroker-Log im Browser öffnen.
4. Mit der **Volvo ID** anmelden und **unbedingt „Remember me“ anhaken!**

#### Manueller Callback-URL-Fallback (ohne offenen Port / ohne Zertifikat)
1. Schritte 1–4 wie oben durchführen.
2. Falls der Browser nach dem Volvo-Login beim Redirect auf `https://...` eine Verbindungs-/Zertifikatsfehlermeldung zeigt: die **komplette URL aus der Browser-Adresszeile** (`https://...?state=...&code=...`) kopieren.
3. Die URL im Tab **„Konfiguration“** in das Feld **„Manuelle Callback-URL (Fallback)“** einfügen und **Speichern**.
4. Der Adapter prüft `state` (CSRF-Schutz), tauscht den Code per gespeichertem PKCE `codeVerifier` gegen Tokens und leert das Feld automatisch wieder.

| Session-Typ | Idle Timeout | Maximale Laufzeit |
|-------------|--------------|-------------------|
| Standard (ohne „Remember me“) | 60 Minuten | 12 Stunden |
| **Mit „Remember me“** | **90 Tage** | **180 Tage** |

Refresh-Token-Rotation ist bei Keycloak standardmäßig aktiv; der Adapter speichert jedes neu ausgestellte `refresh_token` automatisch persistent.

---

### Objektstruktur (`volvo-cars.0`)

```text
volvo-cars.0
├── info
│   ├── connection (boolean)
│   └── api_requests (number)
└── {VIN}
    ├── info (model, modelYear, vin)
    ├── location (latitude, longitude, heading, timestamp)
    ├── odometer (value, timestamp)
    ├── tyres (frontLeft, frontRight, rearLeft, rearRight + Timestamps)
    ├── fuel (amount, amountLevel, distanceToEmpty)
    ├── battery (chargeLevel, distanceToEmpty, timeToFullyCharged, isCharging,
    │            chargerConnectionStatus, chargingStatus, targetChargeLevel)
    ├── doors (frontLeft, frontRight, rearLeft, rearRight, hood, tailgate)
    ├── windows (frontLeft, frontRight, rearLeft, rearRight)
    ├── lock (status)
    ├── engine (status, hoursToService)
    └── commands (lock, climatizationStart, climatizationStop, flash,
                  honk, honkAndFlash, engineStart, engineStop)
```

---

### OAuth2 & API Endpunkte

- **Authorization (Keycloak):** `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth`
- **Token (Keycloak):** `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token`
- **Token Auth:** HTTP Basic (`client_secret_basic`)
- **Connected Vehicle API:** `https://api.volvocars.com/connected-vehicle/v2`
- **Energy API v2:** `https://api.volvocars.com/energy/v2`
- **Location API:** `https://api.volvocars.com/location`

---

### Troubleshooting

- **`invalid_scope` beim Login:** Die im Adapter-Tab **„Scopes (Volvo Portal)“** gesetzten Häkchen weichen von den Scopes deiner App im Volvo Developer Portal ab.
- **Browser-Fehler beim HTTPS-Callback:** Gültiges Zertifikat unter *Systemeinstellungen → Zertifikate* und im Tab *Konfiguration* wählen — oder die Redirect-URL aus der Browser-Adresszeile in **„Manuelle Callback-URL (Fallback)“** einfügen.
- **`404` bei Energy API v2:** Bei reinen Verbrennern ohne Hybrid/EV-Antrieb nicht verfügbar (wird nur auf `debug` geloggt).
- **Token abgelaufen / `400` oder `401` beim Refresh:** Neu authentifizieren und beim Volvo ID Login **„Remember me“** anhaken (sonst läuft die Session nach 60 Min Idle / 12 Std Max ab).
- **Adapter-Icon zeigt ioBroker-Platzhalter:** Solange das GitHub-Repository privat ist, liefert `extIcon` `404`. Sobald das Repo auf *public* steht (plus `iob update` + `Strg+F5`), wird `admin/volvo.png` überall angezeigt.

---

### Tests & Linting

```bash
npm run lint
npm test
```

### Veröffentlichung / Pre-Release Check

Sobald das GitHub-Repository auf **public** umgestellt ist, vor dem Einreichen ins offizielle ioBroker-Repository einmalig den Repo-Checker ausführen:

```bash
npx @iobroker/repochecker superflip1/ioBroker.volvo-cars
```

### Changelog

#### 0.2.1 (2026-12-30)
* Fixed infinite adapter restart loop when starting OAuth by storing temporary PKCE verifier & `state` in the instance data directory (`pending-oauth.json`, mode `0600`, 15 min TTL) instead of mutating `system.adapter.*.native`
* Combined token persistence and OAuth flag reset (`startOAuth: false`, `manualCallbackUrl: ''`) into a single atomic `extendForeignObjectAsync` call

#### 0.2.0 (2026-12-30)
* Hardened security: strict `state.val === true` check + 5s cooldown + `finally` reset on vehicle commands, removed token/GPS/code logging & HTML echo, escaped HTML in OAuth Admin message, added 15s HTTP timeouts, single-flight token refresh lock, and HTTP 429 backoff
* Improved performance & lifecycle: async TLS cert loading (`fs.promises.readFile`), `setStateChangedAsync` for telemetry, overlap guard (`isUpdating`), managed timer cleanup in `onUnload()`, central `CONFIG` constants
* Fixed `discoverVehicles()` for Connected Vehicle API v2 object array (`[{ vin }]`) + VIN validation (`normalizeVin`)
* Populated `{VIN}.info.*` once at startup (`GET vehicles/{vin}`), `{VIN}.fuel.distanceToEmpty` (`GET vehicles/{vin}/statistics`), and `{VIN}.engine.hoursToService` (`GET vehicles/{vin}/diagnostics`)
* Merged `updateInterval` into the first tab (**Konfiguration**) and removed the redundant Settings tab
* Cleanup: removed unused `lib/volvo-api.js`, legacy markdown drafts (`DEVELOPMENT.md`, `QUICKSTART.md`, `SETUP.md`), unused `onMessage`/`testPing` handlers, and unused consumption unit settings; added `.gitattributes` and real ESLint script

#### 0.1.1 (2026-12-30)
* Added HTTPS support in `OAuthServer` using ioBroker certificates (`system.certificates` / Let's Encrypt collections)
* Added manual Callback-URL fallback (`manualCallbackUrl`) with persisted PKCE verifier & `state`
* Migrated `updateBattery()` from deprecated `recharge-status` to Volvo Energy API v2 (`/energy/v2/vehicles/{vin}/state`)
* Added `chargerConnectionStatus`, `chargingStatus`, and `targetChargeLevel` battery states

#### 0.1.0 (2026-12-30)
* Initial release of `iobroker.volvo-cars`
* Migrated OAuth2 endpoints to Volvo Keycloak (`auth.volvocars.com/realms/volvocars`)
* Enforced PKCE (`S256`) and added `state` CSRF validation
* Added customizable `redirectUri`, `oauthPort`, and `oauthBindAddress`
* Reorganized Admin UI scopes to match the Volvo Developer Portal API structure

### License

MIT License

Copyright (c) 2026 superflip1 <github@stadler.priv.at>
