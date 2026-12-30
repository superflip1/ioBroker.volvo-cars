# ioBroker.volvo-cars (Deutsche Dokumentation)

![Logo](../../admin/volvo.png)

> [English README](../../README.md)

## Volvo Cars API Adapter für ioBroker (Keycloak OAuth2 + PKCE)

Dieser Adapter bindet Volvo-Fahrzeuge über die offizielle **[Volvo Cars API](https://developer.volvocars.com/)** mit der neuen **Keycloak-Authentifizierung** (`auth.volvocars.com`), verpflichtendem **PKCE (`S256`)**, **`state`-CSRF-Schutz** und **anpassbarer Callback-URI (HTTPS/HTTP + manueller Fallback)** an ioBroker an.

### Warum dieser Adapter? (Offizielles Keycloak OAuth2 + PKCE)

Volvo Cars stellt alle API-Anwendungen vom alten Volvo-ID-System (`volvoid.eu.volvocars.com` / `dc-...`-Clients, Abschaltung nach dem **31. Januar 2027**) auf **Keycloak** (`auth.volvocars.com`) mit verpflichtendem **OAuth2 Authorization Code Flow + PKCE (`S256`)** und Refresh-Token-Rotation um.

Im Unterschied zu `ioBroker.volvo` (Login mit Volvo-ID E-Mail, Passwort und E-Mail-OTP) ist **`ioBroker.volvo-cars` nativ für den offiziellen Volvo Developer Portal Keycloak-OAuth2+PKCE-Flow** mit eigener publizierter App (`vid-dc-...`) ausgelegt:
- **Kein Volvo-ID-Passwort im Adapter** — die Anmeldung erfolgt ausschließlich direkt auf der offiziellen Volvo-Keycloak-Loginseite.
- **Granulare Scope-Kontrolle** — es werden nur die explizit gewählten API-Berechtigungen angefordert (z. B. `conve:unlock` oder `conve:honk_flash` gezielt deaktivierbar).
- **Zukunftssicher für Volvos Keycloak-IAM** — vollständiges PKCE (`S256`), `state`-CSRF-Prüfung, Refresh-Token-Rotation und Energy API v2.

### Features

- **Keycloak OAuth2 + PKCE (`S256`)**: Kompatibel mit den neuen Volvo `vid-dc-...` Client-IDs (abgelöstes PingFederate/`dc-...` läuft nach dem 31. Januar 2027 aus).
- **CSRF-Schutz (`state`)**: Jede Authentifizierung generiert und prüft einen zufälligen `state`-Parameter.
- **Anpassbare Callback-URI (HTTPS & HTTP)**: Redirect URI, lokaler Listener-Port, Bind-Adresse und ioBroker-Zertifikate (`system.certificates` / Let's Encrypt Collection) sind frei konfigurierbar — inklusive manuellem Callback-URL-Fallback.
- **Volvo-Portal-kompatible Scopes**: Exakt 1:1 nach den 4 Gruppen im Volvo Developer Portal (`Connected Vehicle API`, `Energy API`, `Energy Device API`, `Location API`) im 2-Spalten-Layout aufgebaut (zuzüglich `openid` als Pflicht-Scope).
- **Fahrzeugdaten & Steuerung**: Position, Kilometerstand, Kraftstoffstand, Batteriestand & Ladestatus (Energy API v2), Tank-Restreichweite (`statistics`), Service-Stunden (`diagnostics`), Türen, Fenster, Zentralverriegelung, Motorstatus, Reifenstatus und Fernbefehle.

---

### Voraussetzungen

#### 1. Volvo ID & Fahrzeug verknüpfen

- Dein Fahrzeug muss in der offiziellen **Volvo Cars App** mit deiner **Volvo ID** verknüpft und aktiv verbunden sein.
- Verwende dieselbe E-Mail / **Volvo ID** für die Anmeldung im [Volvo Cars Developer Portal](https://developer.volvocars.com/).
- Prüfe im Developer Portal, dass dein Fahrzeug unter deinem Account sichtbar/verknüpft ist.
- *Optional für GPS-Tracking (`location:read`):* **Location-Sharing** in der Volvo Cars App aktivieren.

#### 2. Neue API Application anlegen & publizieren

1. Im [Volvo Cars Developer Portal](https://developer.volvocars.com/account/) eine neue API Application erstellen und **publizieren**.
2. Du erhältst:
   - **Client ID** (Format `vid-dc-...`)
   - **Client Secret** *(wird nur einmal angezeigt — sofort sicher speichern!)*
   - **VCC API Key**
3. **Redirect URI (Callback URL)** registrieren:
   - **Wofür ist der Callback da?** Nach dem Login bei Volvo leitet dein Browser den einmaligen `Authorization Code` (inkl. `state`) an diese URL zurück, damit der Adapter ihn automatisch gegen Access- und Refresh-Token tauschen kann.
   - **Wohin muss sie zeigen?** Auf dein **ioBroker-System** — entweder direkt auf den HTTPS-Callback-Server dieses Adapters (z.B. `https://your-iobroker.example.com:3456/callback`) oder auf einen vorgeschalteten Reverse Proxy, der intern an den lokalen Callback-Port des ioBroker weiterleitet.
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
| **Redirect URI (Callback URL)** | `https://your-iobroker.example.com:3456/callback` | Exakt die im Developer Portal eingetragene Callback-URI auf dein ioBroker-System (Volvo erfordert **`https://`**; **`localhost` ist nicht mehr zulässig**) |
| **Lokaler Callback-Port** | `3456` | Port des lokalen HTTP/HTTPS-Servers (darf hinter einem Reverse Proxy vom Redirect-URI-Port abweichen) |
| **Bind-Adresse** | `0.0.0.0` | `0.0.0.0` für LAN-Zugriff, `127.0.0.1` nur lokal |
| **HTTPS für Callback-Server verwenden** | `true` | Nutzt ioBroker-Zertifikate (`system.certificates` / Let's Encrypt Collection); deaktivieren hinter einem Reverse Proxy |
| **OAuth-Login starten (in neuem Tab öffnen)** | Button | Startet den Callback-Server ohne Adapter-Neustart, öffnet den Volvo-ID-Login direkt in einem neuen Browser-Tab und zeigt den Link als Fallback darunter zum Kopieren (sowie im Log) |
| **OAuth-Flow beim Speichern starten** | `false` | Startet den Callback-Server nach „Speichern“ und zeigt den Login-Link ebenfalls im Admin UI (mit Kopier-Button) sowie im Log |
| **OAuth Login URL** | *(read-only)* | Zeigt die aktive Login-URL mit Copy-to-Clipboard-Button (wird nicht in der Konfiguration gespeichert) |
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
2. Auf **„OAuth-Login starten (in neuem Tab öffnen)“** klicken (ohne Neustart) — *oder* **„OAuth-Flow beim Speichern starten“** aktivieren und speichern.
3. Der Volvo-ID-Login öffnet sich direkt in einem neuen Browser-Tab. Falls ein Popup-Blocker das verhindert, den Link einfach per Kopier-Icon aus **„OAuth Login URL“** (oder aus dem ioBroker-Log) nehmen.
4. Mit der **Volvo ID** anmelden und **unbedingt „Remember me“ anhaken!**

#### Manueller Callback-URL-Fallback (ohne offenen Port / ohne Zertifikat)
1. Schritte 1–4 wie oben durchführen.
2. Falls der Browser nach dem Volvo-Login beim Redirect auf `https://...` eine Verbindungs-/Zertifikatsfehlermeldung zeigt: die **komplette URL aus der Browser-Adresszeile** (`https://...?state=...&code=...`) kopieren.
3. Die URL im Tab **„Konfiguration“** in das Feld **„Manuelle Callback-URL (Fallback)“** einfügen und **Speichern**.
4. Der Adapter prüft `state` (CSRF-Schutz), tauscht den Code per gespeichertem PKCE `codeVerifier` (`pending-oauth.json`, 15 Min gültig) gegen Tokens und leert das Feld automatisch wieder.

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

---

### Lizenz

MIT License — Copyright (c) 2026 superflip1 <github@stadler.priv.at>
