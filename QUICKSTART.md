# ioBroker Volvo Adapter - Quick Start Guide

## 🚀 In 5 Minuten zum fertigen Adapter

### Schritt 1: Projekt erstellen (2 Min)

```bash
# Adapter Creator
npx @iobroker/create-adapter

# Projekt-Setup
cd ioBroker.volvo
npm install axios querystring --save
```

### Schritt 2: Code-Dateien einfügen (2 Min)

Kopiere aus diesem Repository:

| Datei | Beschreibung | Pflicht |
|-------|--------------|---------|
| `main.js` | Haupt-Adapter Code | ✅ |
| `lib/volvo-api.js` | API Client Bibliothek | ✅ |
| `io-package.json` | Adapter Metadaten | ✅ |
| `admin/jsonConfig.json` | Admin UI Konfiguration | ✅ |
| `package.json` | NPM Dependencies | ✅ |
| `README.md` | Dokumentation | ✅ |
| `.gitignore` | Git Ignore Rules | ⚠️ |
| `LICENSE` | MIT Lizenz | ⚠️ |

### Schritt 3: Testen (1 Min)

```bash
# Dev-Server starten
dev-server setup
dev-server watch

# In neuem Terminal
dev-server start

# Admin öffnen: http://localhost:8081
```

---

## 📋 Vollständige Checkliste

### Entwicklungsumgebung

- [ ] Node.js 14+ installiert
- [ ] Git installiert
- [ ] `@iobroker/create-adapter` global installiert
- [ ] `@iobroker/dev-server` global installiert
- [ ] VSCode oder anderer Editor

### Volvo Developer Account

- [ ] Account erstellt: https://developer.volvocars.com/
- [ ] Mit **gleicher E-Mail** wie Volvo ID
- [ ] API Application erstellt
- [ ] **Client ID** notiert
- [ ] **Client Secret** notiert (nur einmal sichtbar!)
- [ ] **VCC API Key** generiert
- [ ] **Redirect URI** gesetzt: `urn:ietf:wg:oauth:2.0:oob`
- [ ] **Alle Scopes** ausgewählt

### Code-Dateien

- [ ] `main.js` kopiert und angepasst
- [ ] `lib/volvo-api.js` kopiert
- [ ] `io-package.json` kopiert und Metadaten angepasst
- [ ] `admin/jsonConfig.json` kopiert
- [ ] `package.json` Dependencies geprüft
- [ ] `README.md` mit eigenen Infos befüllt
- [ ] `.gitignore` kopiert
- [ ] `LICENSE` mit eigenem Namen

### GitHub Repository

- [ ] Repository erstellt: `ioBroker.volvo` (Groß-/Kleinschreibung!)
- [ ] Code gepusht
- [ ] GitHub Secrets konfiguriert:
  - [ ] `GITHUB_TOKEN` (automatisch)
  - [ ] `NPM_TOKEN` (von npmjs.com)
- [ ] GitHub Actions aktiviert
- [ ] Release workflow getestet

### NPM Publishing

- [ ] NPM Account erstellt
- [ ] `npm login` ausgeführt
- [ ] Package Name geprüft: `iobroker.volvo` (alles klein!)
- [ ] Erste Version veröffentlicht: `npm publish`

### ioBroker Repository

- [ ] Fork von `ioBroker/ioBroker.repositories`
- [ ] Eintrag in `sources-dist.json` erstellt
- [ ] Pull Request eingereicht
- [ ] Review abgewartet

---

## 🎯 Wichtigste Konzepte

### OAuth2 Flow

```
1. User klickt "Autorisierungs-Link"
   ↓
2. User meldet sich mit Volvo ID an
   ↓
3. User erhält Authorization Code (6-stellig)
   ↓
4. Adapter tauscht Code gegen Access/Refresh Token
   ↓
5. Adapter speichert Tokens in Konfiguration
   ↓
6. Access Token wird automatisch erneuert (alle ~60 Min)
```

### State-Struktur

```
volvo.0
├── info
│   ├── connection (boolean) - API Verbindung
│   └── api_requests (number) - Anfragen heute
└── YV1234567890ABCDE (VIN)
    ├── location
    │   ├── latitude
    │   ├── longitude
    │   └── heading
    ├── odometer
    ├── fuel
    ├── battery
    ├── doors
    ├── windows
    ├── lock
    ├── engine
    └── commands (Buttons)
        ├── lock
        ├── unlock
        ├── climatizationStart
        └── ...
```

### API Rate Limit

- **Limit:** 10.000 Requests/Tag pro API Key
- **Standard-Interval:** 300s (5 Min) = ~288 Requests/Tag ✅
- **Counter:** `info.api_requests` zeigt aktuelle Anzahl
- **Reset:** Automatisch um Mitternacht

---

## 🛠️ Wichtige NPM Commands

```bash
# Entwicklung
npm run watch           # Dateiänderungen überwachen
npm run test           # Tests ausführen
npm run lint           # Code-Style prüfen

# Build & Release
npm run build          # TypeScript kompilieren (falls verwendet)
npm run translate      # Übersetzungen aktualisieren
npm run release        # Automatisches Release

# NPM
npm version patch      # Version bump: 0.1.0 -> 0.1.1
npm version minor      # Version bump: 0.1.0 -> 0.2.0
npm version major      # Version bump: 0.1.0 -> 1.0.0
npm publish           # Auf NPM veröffentlichen
```

---

## 🐛 Häufige Fehler & Lösungen

### ❌ "Token exchange failed"

**Ursache:** Credentials falsch oder Authorization Code abgelaufen

**Lösung:**
```bash
# 1. Credentials überprüfen
# 2. Neuen Authorization Code holen
# 3. Code sofort verwenden (max. 10 Min gültig)
```

### ❌ "Invalid redirect URI"

**Ursache:** Redirect URI im Developer Portal stimmt nicht

**Lösung:**
```
Developer Portal → Application bearbeiten
→ Redirect URI: urn:ietf:wg:oauth:2.0:oob
→ Speichern
```

### ❌ "Vehicle not found"

**Ursache:** VIN falsch oder Fahrzeug nicht verknüpft

**Lösung:**
```bash
# 1. VIN prüfen (17 Zeichen)
# 2. Fahrzeug in Volvo App sichtbar?
# 3. Region unterstützt?
```

### ❌ "Rate limit exceeded"

**Ursache:** 10.000 Requests/Tag überschritten

**Lösung:**
```bash
# 1. Update-Intervall erhöhen
# 2. Bis Mitternacht warten
# 3. Mehrere API Keys verwenden (1 pro Fahrzeug)
```

---

## 📚 Datei-Übersicht

### Core Files

| Datei | Zeilen | Beschreibung |
|-------|--------|--------------|
| `main.js` | ~600 | Hauptlogik, OAuth2, State Management |
| `lib/volvo-api.js` | ~400 | API Client, HTTP Requests |
| `io-package.json` | ~100 | Adapter Metadaten, Konfiguration |
| `admin/jsonConfig.json` | ~150 | Admin UI Definition |
| `package.json` | ~50 | NPM Dependencies |

### Documentation

| Datei | Beschreibung |
|-------|--------------|
| `README.md` | User-Dokumentation |
| `SETUP.md` | Setup-Anleitung |
| `DEVELOPMENT.md` | Entwickler-Tutorial |
| `CHANGELOG.md` | Versions-Historie |

### Configuration

| Datei | Beschreibung |
|-------|--------------|
| `.gitignore` | Git Ignore Rules |
| `.eslintrc.json` | Code-Style Rules |
| `.releaseconfig.json` | Release Automation |
| `LICENSE` | MIT Lizenz |

---

## 🎓 Lernressourcen

### ioBroker

- **Adapter Development:** https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterdev.md
- **Best Practices:** https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterpublish.md
- **Forum:** https://forum.iobroker.net/
- **Discord:** https://discord.gg/5jGWNKnpZ8

### Volvo API

- **Documentation:** https://developer.volvocars.com/apis/connected-vehicle/
- **OpenAPI Spec:** https://developer.volvocars.com/apis/connected-vehicle/v2/openapi/
- **Support:** developer.portal@volvocars.com

### OAuth2

- **RFC 6749:** https://datatracker.ietf.org/doc/html/rfc6749
- **OAuth.net:** https://oauth.net/2/
- **Auth0 Docs:** https://auth0.com/docs/get-started/authentication-and-authorization-flow

---

## 🤝 Contribution

### Issue melden

```markdown
**Problem:**
Kurze Beschreibung des Problems

**Umgebung:**
- ioBroker Version: X.X.X
- Adapter Version: X.X.X
- Node.js Version: X.X.X

**Logs:**
```
[Relevante Log-Einträge]
```

**Schritte zum Reproduzieren:**
1. ...
2. ...
```

### Pull Request erstellen

```bash
# Fork erstellen
git clone https://github.com/yourusername/ioBroker.volvo.git
cd ioBroker.volvo

# Branch erstellen
git checkout -b feature/neue-funktion

# Änderungen machen
# ...

# Committen
git add .
git commit -m "feat: Neue Funktion hinzugefügt"

# Pushen
git push origin feature/neue-funktion

# PR auf GitHub erstellen
```

---

## 📞 Support

### Schnelle Hilfe

1. **README lesen** - Steht es da schon?
2. **Issues durchsuchen** - Wurde es schon gefragt?
3. **Forum fragen** - Andere User helfen gern
4. **Issue erstellen** - Detaillierte Beschreibung

### Support-Kanäle

- **GitHub Issues:** Bugs & Feature Requests
- **GitHub Discussions:** Fragen & Diskussionen
- **ioBroker Forum:** Community Support
- **Discord:** Live Chat

---

## ✅ Pre-Release Checklist

Vor dem ersten Release:

- [ ] Alle Tests laufen durch
- [ ] README ist vollständig
- [ ] Changelog ist aktuell
- [ ] Version in `package.json` und `io-package.json` stimmt überein
- [ ] GitHub Repository ist public
- [ ] NPM Package ist veröffentlicht
- [ ] Icon `admin/volvo.png` ist vorhanden (256x256px)
- [ ] Screenshots für README erstellt
- [ ] License ist korrekt (MIT)
- [ ] Author Email ist korrekt

---

## 🎉 Geschafft!

**Glückwunsch!** Du hast jetzt einen funktionierenden ioBroker Volvo Adapter.

**Nächste Schritte:**

1. Testen, testen, testen
2. Community um Feedback bitten
3. Issues bearbeiten
4. Features erweitern
5. Viel Spaß beim Entwickeln! 🚗💨

---

## 📝 Lizenz & Credits

**Lizenz:** MIT

**Basiert auf:**
- HomeAssistant Volvo Integration von Thomas D
- Volvo Connected Vehicle API
- ioBroker Adapter Template

**Danke an:**
- ioBroker Community
- Volvo Developer Team
- Alle Contributors & Tester