# Setup-Anleitung für ioBroker.volvo Adapter

## Entwicklungsumgebung einrichten

### 1. Voraussetzungen installieren

```bash
# Node.js (Version 14 oder höher)
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# Git
sudo apt install -y git

# ioBroker Adapter Creator
npm install -g @iobroker/create-adapter

# ioBroker Dev-Server (für lokale Entwicklung)
npm install -g @iobroker/dev-server
```

### 2. Adapter-Projekt erstellen

```bash
# Adapter Creator starten
npx @iobroker/create-adapter

# Folgende Angaben machen:
# - Adapter Name: volvo
# - Description: Volvo Connected Vehicle API Integration
# - Keywords: volvo, car, vehicle, oauth2
# - Language: JavaScript
# - Admin UI: JSON Config
# - Features: keine Extras nötig
```

### 3. Projekt-Struktur

```
ioBroker.volvo/
├── admin/                  # Admin UI Dateien
│   ├── jsonConfig.json    # Admin Konfiguration
│   ├── volvo.png          # Adapter Icon
│   └── index_m.html       # (falls benötigt)
├── lib/                    # Bibliotheken/Module
│   └── volvo-api.js       # API Client (optional)
├── test/                   # Tests
│   └── integration.js     # Integrationstests
├── main.js                # Haupt-Adapter Code
├── io-package.json        # Adapter Metadaten
├── package.json           # NPM Dependencies
├── README.md              # Dokumentation
├── LICENSE                # MIT Lizenz
└── .gitignore
```

### 4. Dependencies installieren

```bash
cd ioBroker.volvo
npm install
```

### 5. Lokale Entwicklung mit Dev-Server

```bash
# Dev-Server starten (erstellt lokale ioBroker-Installation)
dev-server setup

# Adapter watch mode starten
dev-server watch

# ioBroker starten
dev-server start

# Admin UI öffnen: http://localhost:8081
```

## Volvo Developer Portal einrichten

### 1. Account erstellen

1. Gehe zu https://developer.volvocars.com/
2. Klicke auf "Sign Up" / "Register"
3. Verwende die **gleiche E-Mail wie für deine Volvo ID**
4. Bestätige deine E-Mail-Adresse

### 2. API Application erstellen

1. Einloggen auf https://developer.volvocars.com/
2. Navigiere zu "Your API Applications"
3. Klicke auf "Create Application"

**Wichtige Einstellungen:**

| Feld | Wert |
|------|------|
| **Application Name** | ioBroker Integration (frei wählbar) |
| **Application Type** | Service |
| **Redirect URIs** | `urn:ietf:wg:oauth:2.0:oob` |

### 3. Scopes auswählen

Wähle alle Scopes aus, die du benötigst:

**Connected Vehicle API:**
- ✅ `conve:brake_status`
- ✅ `conve:climatization_start_stop`
- ✅ `conve:command_accessibility`
- ✅ `conve:commands`
- ✅ `conve:diagnostics_engine_status`
- ✅ `conve:diagnostics_workshop`
- ✅ `conve:doors_status`
- ✅ `conve:engine_status`
- ✅ `conve:fuel_status`
- ✅ `conve:honk_flash`
- ✅ `conve:lock`
- ✅ `conve:lock_status`
- ✅ `conve:odometer_status`
- ✅ `conve:unlock`
- ✅ `conve:warnings`
- ✅ `conve:windows_status`

**Energy API (für Elektro-/Hybrid-Fahrzeuge):**
- ✅ `energy:battery_charge_level`
- ✅ `energy:charging_connection_status`
- ✅ `energy:charging_system_status`
- ✅ `energy:electric_range`
- ✅ `energy:estimated_charging_time`
- ✅ `energy:recharge_status`

### 4. Credentials notieren

Nach dem Erstellen erhältst du:
- **Client ID** (z.B. `abc123def456`)
- **Client Secret** (nur einmal angezeigt!)
- **VCC API Key** (wird separat generiert)

**⚠️ WICHTIG:** Speichere das Client Secret sofort! Es wird nur einmal angezeigt.

## Adapter in ioBroker installieren

### Option 1: Über GitHub (während Entwicklung)

```bash
# Im ioBroker Admin UI
# Adapter → GitHub-Katze Symbol → Custom
# URL eingeben: https://github.com/yourusername/ioBroker.volvo/tarball/main

# Oder via CLI
cd /opt/iobroker
iobroker url https://github.com/yourusername/ioBroker.volvo/tarball/main
```

### Option 2: Lokal installieren (Entwicklung)

```bash
cd /opt/iobroker
npm install /pfad/zu/ioBroker.volvo

# Adapter aktivieren
iobroker add volvo
```

### Option 3: Via NPM (nach Veröffentlichung)

```bash
cd /opt/iobroker
npm install iobroker.volvo
iobroker add volvo
```

## Adapter konfigurieren

### 1. Instanz erstellen

1. ioBroker Admin öffnen
2. Zu "Adapter" navigieren
3. "Volvo" suchen
4. Auf ➕ klicken um Instanz zu erstellen

### 2. OAuth2 Authentifizierung

**Schritt 1: Credentials eingeben**
- Client ID eintragen
- Client Secret eintragen
- VCC API Key eintragen
- Speichern

**Schritt 2: Autorisieren**
1. Klicke auf "Autorisierungs-Link öffnen"
2. Melde dich mit deiner **Volvo ID** an (nicht Developer Account!)
3. Akzeptiere die Berechtigungen
4. Kopiere den **6-stelligen Authorization Code**
5. Füge den Code in das Feld "Authorization Code" ein
6. Speichern

**Schritt 3: Fertig!**
- Der Adapter tauscht automatisch den Code gegen Tokens
- Access Token wird automatisch erneuert
- Du musst dich nicht erneut anmelden

### 3. Einstellungen anpassen

- **VIN**: Wird automatisch erkannt (kann überschrieben werden)
- **Update-Intervall**: Standard 300 Sekunden (5 Minuten)
- **Einheiten**: Nach Bedarf anpassen

## Troubleshooting

### "Token exchange failed"

**Problem:** Authorization Code konnte nicht gegen Token getauscht werden

**Lösungen:**
```bash
# 1. Prüfe die Credentials
# - Client ID korrekt?
# - Client Secret korrekt?
# - VCC API Key korrekt?

# 2. Prüfe Redirect URI
# - Muss exakt sein: urn:ietf:wg:oauth:2.0:oob
# - Groß-/Kleinschreibung beachten!

# 3. Authorization Code erneut holen
# - Codes sind nur ~10 Minuten gültig
# - Neuen Code anfordern und sofort verwenden

# 4. Logs prüfen
# Im ioBroker Admin: Logs → volvo.0 → debug
```

### "Invalid scope"

**Problem:** Ein oder mehrere Scopes sind ungültig

**Lösung:**
- Gehe zu Volvo Developer Portal
- Bearbeite deine Application
- Stelle sicher, dass ALLE benötigten Scopes ausgewählt sind
- Speichern und neue Authentifizierung durchführen

### "Vehicle not found"

**Problem:** VIN wird nicht automatisch erkannt

**Lösung:**
```bash
# 1. VIN manuell eingeben
# - Format: YV1234567890ABCDE (17 Zeichen)
# - Findest du in Fahrzeugschein oder Türrahmen

# 2. Prüfe Fahrzeug-Verknüpfung
# - Fahrzeug muss mit deiner Volvo ID verknüpft sein
# - In der offiziellen Volvo App sichtbar?

# 3. Region prüfen
# - Nur Europa, Naher Osten, Afrika unterstützt
# - Siehe: https://developer.volvocars.com/terms-and-conditions/apis-supported-locations/
```

### "API Rate Limit erreicht"

**Problem:** 10.000 Requests/Tag überschritten

**Lösung:**
```bash
# 1. Update-Intervall erhöhen
# 300s = ~288 Requests/Tag ✅
# 180s = ~480 Requests/Tag ⚠️
# 60s = ~1440 Requests/Tag ❌

# 2. Mehrere API Keys erstellen
# - Pro Fahrzeug eigenen API Key
# - Limit gilt pro API Key

# 3. Bis Mitternacht warten
# - Counter wird automatisch zurückgesetzt
```

### Debug Modus aktivieren

```bash
# Via ioBroker Admin
# Instanzen → volvo.0 → Zahnrad → Log level: debug

# Via CLI
iobroker set volvo.0 loglevel debug

# Logs anschauen
tail -f /opt/iobroker/log/iobroker.*.log | grep volvo
```

## Nützliche Commands

```bash
# Adapter neu starten
iobroker restart volvo.0

# Adapter stoppen
iobroker stop volvo.0

# Adapter deinstallieren
iobroker del volvo.0
iobroker uninstall volvo

# Logs anzeigen
iobroker logs volvo.0

# States anzeigen
iobroker state volvo.0.*

# Objekte anzeigen
iobroker object volvo.0.*
```

## Weitere Ressourcen

- **Volvo API Docs:** https://developer.volvocars.com/apis/connected-vehicle/
- **ioBroker Adapter Dev:** https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterdev.md
- **OAuth2 Spec:** https://oauth.net/2/
- **GitHub Issues:** https://github.com/yourusername/ioBroker.volvo/issues

## Support

Bei Problemen:
1. README durchlesen
2. GitHub Issues durchsuchen
3. Neues Issue erstellen mit:
   - ioBroker Version
   - Adapter Version
   - Log-Auszug (debug level)
   - Beschreibung des Problems