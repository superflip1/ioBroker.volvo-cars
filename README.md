# ioBroker.volvo-cars

![Logo](admin/volvo.png)

[![NPM version](https://img.shields.io/npm/v/iobroker.volvo-cars.svg)](https://www.npmjs.com/package/iobroker.volvo-cars)
[![Downloads](https://img.shields.io/npm/dm/iobroker.volvo-cars.svg)](https://www.npmjs.com/package/iobroker.volvo-cars)

## Volvo Cars API Adapter für ioBroker (Keycloak OAuth2 + PKCE)

Dieser Adapter bindet Volvo-Fahrzeuge über die offizielle **Volvo Cars API** mit der neuen **Keycloak-Authentifizierung** (`auth.volvocars.com`), verpflichtendem **PKCE (`S256`)**, **`state`-CSRF-Schutz** und **anpassbarer Callback-URI** an ioBroker an.

### Features

- **Keycloak OAuth2 + PKCE (`S256`)**: Kompatibel mit den neuen Volvo `vid-dc-...` Client-IDs (abgelöstes PingFederate/`dc-...` läuft nach dem 31. Januar 2027 aus).
- **CSRF-Schutz (`state`)**: Jede Authentifizierung generiert und prüft einen zufälligen `state`-Parameter.
- **Anpassbare Callback-URI**: Redirect URI, lokaler Listener-Port und Bind-Adresse sind frei konfigurierbar (ideal für LAN-Zugriff, Port-Forwarding oder Reverse Proxy).
- **Volvo-Portal-kompatible Scopes**: Exakt 1:1 nach den 4 Gruppen im Volvo Developer Portal (`Connected Vehicle API`, `Energy API`, `Energy Device API`, `Location API`) im 2-Spalten-Layout aufgebaut (zuzüglich `openid` als Pflicht-Scope).
- **Fahrzeugdaten & Steuerung**: Position, Kilometerstand, Kraftstoff-/Batteriestand, Türen, Fenster, Zentralverriegelung, Motorstatus, Reifenstatus und Fernbefehle (z.B. Verriegeln, Vorklimatisierung).

### Namenskonvention (npm / GitHub / ioBroker)

- **GitHub Repository:** `ioBroker.volvo-cars` (mit großem `B`)
- **npm Paketname (`package.json`):** `iobroker.volvo-cars` (komplett kleingeschrieben)
- **Interner Adapter-Name (`io-package.json` `common.name`):** `volvo-cars` (ohne Präfix)

### Voraussetzungen

1. **Volvo Developer Account** unter [https://developer.volvocars.com/](https://developer.volvocars.com/) erstellen.
2. **Neue API Application** anlegen & publizieren (liefert eine neue `vid-dc-...` Client ID, ein Client Secret und einen VCC API Key):
   - **Redirect URI** registrieren, z.B. `http://localhost:3000/callback` oder eine eigene URI wie `http://<iobroker-ip>:3000/callback` (muss exakt mit der Einstellung im Adapter übereinstimmen!).
   - **Scopes** auswählen und exakt dieselben Häkchen im Adapter-Tab **„Scopes (Volvo Portal)“** setzen.
     - *Hinweis:* Nicht konfigurierte Scopes lehnt Keycloak mit `invalid_scope` ab. Standardmäßig sind die im Portal ausgewählten Scopes aktiviert (`conve:honk_flash`, `conve:unlock`, `energy_device:user_id_token:readwrite`, `energy_device:wallbox:write` und `energy_device:wallbox:control` sind aus).
3. **Client ID**, **Client Secret** und **VCC API Key** notieren.

### Konfiguration

#### Tab „Credentials“

| Parameter | Standard | Beschreibung |
|-----------|----------|--------------|
| **Client ID** | – | Client ID aus dem Volvo Developer Portal (z.B. `vid-dc-...`) |
| **Client Secret** | – | Client Secret aus dem Volvo Developer Portal |
| **VCC API Key** | – | VCC API Key aus dem Developer Portal |
| **Redirect URI (Callback URL)** | `https://localhost:3000/callback` | Exakt die im Developer Portal eingetragene Callback-URI (Volvo erfordert `https://`) |
| **Lokaler Callback-Port** | `3000` | Port des lokalen HTTP/HTTPS-Servers (darf hinter einem Reverse Proxy vom Redirect-URI-Port abweichen) |
| **Bind-Adresse** | `0.0.0.0` | `0.0.0.0` für LAN-Zugriff, `127.0.0.1` nur lokal |
| **HTTPS für Callback-Server verwenden** | `true` | Nutzt ioBroker-Zertifikate (`system.certificates` / Let's Encrypt Collection); deaktivieren hinter einem Reverse Proxy |
| **OAuth-Flow starten** | `false` | Startet den Callback-Server und gibt den Login-Link in den Logs aus |
| **Manuelle Callback-URL (Fallback)** | – | Komplette Redirect-URL (`https://...?state=...&code=...`) aus der Browser-Adresszeile einfügen, falls der automatische Callback fehlschlägt |

#### OAuth2 Authentifizierung & Session-Laufzeit

1. Zugangsdaten, Redirect URI und passende Scopes speichern.
2. **„OAuth-Flow starten“** aktivieren und speichern.
3. Login-Link aus dem ioBroker-Log im Browser öffnen.
4. Mit der **Volvo ID** anmelden und **unbedingt „Remember me“ anhaken!**

| Session-Typ | Idle Timeout | Maximale Laufzeit |
|-------------|--------------|-------------------|
| Standard (ohne „Remember me“) | 60 Minuten | 12 Stunden |
| **Mit „Remember me“** | **90 Tage** | **180 Tage** |

Refresh-Token-Rotation ist bei Keycloak standardmäßig aktiv; der Adapter speichert jedes neu ausgestellte `refresh_token` automatisch persistent.

### OAuth2 Endpunkte (Keycloak)

- **Authorization:** `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth`
- **Token:** `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token`
- **Token Auth:** HTTP Basic (`client_secret_basic`)
- **Connected Vehicle API:** `https://api.volvocars.com/connected-vehicle/v2`
- **Energy API v2:** `https://api.volvocars.com/energy/v2`
- **Location API:** `https://api.volvocars.com/location`

### Tests

```bash
npm test
```

### Changelog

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
