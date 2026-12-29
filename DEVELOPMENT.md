# ioBroker Volvo Adapter - Entwickler-Tutorial

## Schnellstart

### 1. Projekt initialisieren

```bash
# Adapter Creator verwenden
npx @iobroker/create-adapter

# Antworten:
# Name: volvo
# Description: Volvo Connected Vehicle API Integration with OAuth2
# Author: Dein Name
# Email: deine@email.com
# Features: keine Extras
# Admin UI: JSON Config
# Language: JavaScript

cd ioBroker.volvo
```

### 2. Dependencies hinzufügen

```bash
npm install axios querystring --save
```

### 3. Dateien aus diesem Projekt kopieren

Kopiere folgende Dateien in dein Projekt:
- `main.js` - Haupt-Adapter Code
- `lib/volvo-api.js` - API Client
- `io-package.json` - Metadaten
- `admin/jsonConfig.json` - Admin UI
- `package.json` - NPM Config

### 4. Dev-Server starten

```bash
# Einmalig: Dev-Server Setup
dev-server setup

# Adapter im Watch-Mode
dev-server watch

# In neuem Terminal: ioBroker starten
dev-server start
```

Admin UI: http://localhost:8081

## Architektur-Übersicht

```
┌─────────────────────────────────────────────────────────────┐
│                        ioBroker Admin                       │
│                    (Konfiguration über                       │
│                     jsonConfig.json)                         │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│                        main.js                              │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  Adapter Lifecycle                                   │   │
│  │  • onReady()    - Initialisierung                   │   │
│  │  • onStateChange() - Command Handling               │   │
│  │  • onUnload()   - Cleanup                           │   │
│  └─────────────────────────────────────────────────────┘   │
│                         │                                    │
│                         ▼                                    │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  OAuth2 Flow                                         │   │
│  │  • getAuthorizationUrl()                            │   │
│  │  • exchangeAuthorizationCode()                      │   │
│  │  • refreshAccessToken()                             │   │
│  └─────────────────────────────────────────────────────┘   │
│                         │                                    │
│                         ▼                                    │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  Data Management                                     │   │
│  │  • createVehicleObjects()                           │   │
│  │  • updateVehicleData()                              │   │
│  │  • Periodische Updates                              │   │
│  └─────────────────────────────────────────────────────┘   │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│                    lib/volvo-api.js                         │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  API Client                                          │   │
│  │  • request() - Basis HTTP Methode                   │   │
│  │  • getLocation(), getFuel(), etc.                   │   │
│  │  • lock(), unlock(), climatizationStart()           │   │
│  └─────────────────────────────────────────────────────┘   │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│              Volvo Connected Vehicle API                    │
│            https://api.volvocars.com                        │
└─────────────────────────────────────────────────────────────┘
```

## Code-Struktur im Detail

### main.js - Adapter Klasse

```javascript
class Volvo extends utils.Adapter {
    constructor(options) {
        super({...options, name: 'volvo'});
        
        // Event Listener registrieren
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    async onReady() {
        // 1. Konfiguration validieren
        // 2. OAuth2 Authentifizierung
        // 3. Fahrzeug ermitteln
        // 4. Objekte erstellen
        // 5. Erste Datenabfrage
        // 6. Periodische Updates starten
    }

    async onStateChange(id, state) {
        // Commands behandeln (lock, unlock, etc.)
    }

    onUnload(callback) {
        // Cleanup: Intervalle stoppen
    }
}
```

### OAuth2 Flow

#### 1. Authorization URL generieren

```javascript
getAuthorizationUrl() {
    const params = {
        client_id: this.config.clientId,
        response_type: 'code',
        redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
        scope: this.getScopes().join(' ')
    };
    return `${AUTH_URL}?${qs.stringify(params)}`;
}
```

#### 2. Authorization Code gegen Token tauschen

```javascript
async exchangeAuthorizationCode(code) {
    const response = await axios.post(TOKEN_URL, 
        qs.stringify({
            grant_type: 'authorization_code',
            code: code,
            redirect_uri: 'urn:ietf:wg:oauth:2.0:oob'
        }),
        {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': 'Basic ' + Buffer.from(
                    `${clientId}:${clientSecret}`
                ).toString('base64')
            }
        }
    );
    
    // Tokens speichern
    this.accessToken = response.data.access_token;
    this.refreshToken = response.data.refresh_token;
    this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);
}
```

#### 3. Token automatisch erneuern

```javascript
async apiRequest(method, endpoint, data = null) {
    // Token erneuern wenn abgelaufen
    if (!this.tokenExpiry || this.tokenExpiry < new Date(Date.now() + 60000)) {
        await this.refreshAccessToken();
    }
    
    // API Request ausführen
    const response = await axios({
        method: method,
        url: `${API_BASE_URL}/${endpoint}`,
        headers: {
            'Authorization': `Bearer ${this.accessToken}`,
            'vcc-api-key': this.config.vccApiKey
        },
        data: data
    });
    
    return response.data;
}
```

### State Management

#### Objekte erstellen

```javascript
async createVehicleObjects() {
    // Device
    await this.setObjectNotExistsAsync(vin, {
        type: 'device',
        common: { name: `Volvo ${vin}` },
        native: {}
    });
    
    // Channel
    await this.setObjectNotExistsAsync(`${vin}.location`, {
        type: 'channel',
        common: { name: 'Position' },
        native: {}
    });
    
    // State
    await this.setObjectNotExistsAsync(`${vin}.location.latitude`, {
        type: 'state',
        common: {
            name: 'Breitengrad',
            type: 'number',
            role: 'value.gps.latitude',
            read: true,
            write: false,
            unit: '°'
        },
        native: {}
    });
}
```

#### States aktualisieren

```javascript
async updateLocation() {
    const data = await this.apiRequest('GET', `vehicles/${this.vin}/location`);
    
    if (data && data.data) {
        const coords = data.data.geometry.coordinates;
        await this.setStateAsync(`${this.vin}.location.longitude`, coords[0], true);
        await this.setStateAsync(`${this.vin}.location.latitude`, coords[1], true);
    }
}
```

#### Commands behandeln

```javascript
async onStateChange(id, state) {
    if (!state || state.ack) return;
    
    // Nur Commands
    if (!id.includes('.commands.')) return;
    
    const command = id.split('.').pop();
    
    switch (command) {
        case 'lock':
            await this.apiRequest('POST', `vehicles/${this.vin}/commands/lock`);
            break;
        case 'climatizationStart':
            await this.apiRequest('POST', `vehicles/${this.vin}/commands/climatization-start`);
            break;
    }
    
    // State zurücksetzen
    await this.setStateAsync(id, false, true);
    
    // Daten aktualisieren
    setTimeout(() => this.updateVehicleData(), 5000);
}
```

## Admin UI mit JSON Config

### Struktur von jsonConfig.json

```json
{
  "type": "panel",
  "items": {
    "clientId": {
      "type": "text",
      "label": "Client ID",
      "sm": 12
    },
    "clientSecret": {
      "type": "password",
      "label": "Client Secret",
      "sm": 12
    },
    "_authUrl": {
      "type": "staticLink",
      "text": "Autorisierungs-Link",
      "href": "https://...",
      "button": true
    },
    "updateInterval": {
      "type": "number",
      "label": "Update-Intervall",
      "min": 60,
      "max": 3600,
      "default": 300
    }
  }
}
```

### Dynamische Elemente

```json
{
  "_tokenStatus": {
    "type": "staticText",
    "text": "✅ Authentifiziert",
    "hidden": "!data.refreshToken"
  },
  "_authUrl": {
    "type": "staticLink",
    "href": "https://api.volvo.com/auth?client_id={data.clientId}",
    "hidden": "!data.clientId"
  }
}
```

## API Rate Limiting

### Counter implementieren

```javascript
incrementApiCounter() {
    // Täglicher Reset
    const today = new Date().toDateString();
    if (this.lastResetDate !== today) {
        this.apiRequestCount = 0;
        this.lastResetDate = today;
    }
    
    this.apiRequestCount++;
    this.setStateAsync('info.api_requests', this.apiRequestCount, true);
    
    // Warnung
    if (this.apiRequestCount >= 9000) {
        this.log.warn(`API Limit wird erreicht: ${this.apiRequestCount}/10000`);
    }
}
```

### Automatischer Reset

```javascript
scheduleCounterReset() {
    const now = new Date();
    const tomorrow = new Date(
        now.getFullYear(), 
        now.getMonth(), 
        now.getDate() + 1, 
        0, 0, 0
    );
    const timeUntilMidnight = tomorrow - now;
    
    setTimeout(() => {
        this.apiRequestCount = 0;
        this.setStateAsync('info.api_requests', 0, true);
        this.scheduleCounterReset(); // Nächsten Reset planen
    }, timeUntilMidnight);
}
```

## Error Handling

### API Errors

```javascript
try {
    const response = await axios(config);
    return response.data;
} catch (error) {
    if (error.response) {
        const status = error.response.status;
        switch (status) {
            case 401:
                this.log.error('Authentication failed');
                await this.refreshAccessToken();
                break;
            case 429:
                this.log.warn('Rate limit exceeded');
                // Exponential backoff
                await this.delay(60000);
                break;
            case 500:
                this.log.error('Server error');
                break;
        }
    }
    throw error;
}
```

### Token Refresh Errors

```javascript
async refreshAccessToken() {
    try {
        const response = await axios.post(TOKEN_URL, ...);
        this.accessToken = response.data.access_token;
    } catch (error) {
        this.log.error('Token refresh failed');
        await this.setStateAsync('info.connection', false, true);
        // Benutzer muss neu authentifizieren
        this.log.warn('Bitte neu authentifizieren!');
    }
}
```

## Testing

### Unit Tests

```javascript
// test/unit.js
const { expect } = require('chai');
const VolvoAPI = require('../lib/volvo-api');

describe('VolvoAPI', () => {
    it('should generate correct auth URL', () => {
        const api = new VolvoAPI({
            clientId: 'test123'
        }, console);
        
        const url = api.getAuthorizationUrl();
        expect(url).to.include('client_id=test123');
        expect(url).to.include('response_type=code');
    });
    
    it('should convert fuel consumption', () => {
        const api = new VolvoAPI({}, console);
        const mpg = api.convertFuelConsumption(5, 'l/100km', 'mpg_uk');
        expect(mpg).to.be.closeTo(56.5, 0.1);
    });
});
```

### Integration Tests

```javascript
// test/integration.js
const { expect } = require('chai');
const axios = require('axios');

describe('Volvo API Integration', () => {
    it('should connect to API', async () => {
        // Requires valid test credentials
        const response = await axios.get('https://api.volvocars.com/connected-vehicle/v2/vehicles');
        expect(response.status).to.equal(200);
    });
});
```

## Best Practices

### 1. Logging

```javascript
// Info für normale Operationen
this.log.info('Adapter started successfully');

// Debug für Entwicklung
this.log.debug(`API Response: ${JSON.stringify(data)}`);

// Warn für nicht-kritische Probleme
this.log.warn('Token expires soon, refreshing...');

// Error für Fehler
this.log.error(`Failed to update data: ${error.message}`);
```

### 2. State Updates

```javascript
// Immer mit 'ack: true' für Gerätedaten
await this.setStateAsync('location.latitude', 52.52, true);

// 'ack: false' nur für Befehle vom Benutzer
// (wird automatisch von ioBroker gesetzt)
```

### 3. Token Sicherheit

```javascript
// Tokens NIE loggen
this.log.debug(`Access token: ${this.accessToken}`); // ❌ FALSCH

// Nur Status loggen
this.log.debug('Access token refreshed successfully'); // ✅ RICHTIG

// Tokens sicher speichern
await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
    native: {
        accessToken: this.accessToken,  // Wird verschlüsselt gespeichert
        refreshToken: this.refreshToken
    }
});
```

### 4. Async/Await

```javascript
// Async/await verwenden
async onReady() {
    await this.authenticate();
    await this.createObjects();
    await this.updateData();
}

// Error Handling
async updateData() {
    try {
        const data = await this.apiRequest('GET', 'vehicles/location');
        await this.processData(data);
    } catch (error) {
        this.log.error(`Update failed: ${error.message}`);
    }
}
```

## Deployment

### 1. GitHub Release

```bash
# Version bumpen
npm version patch  # 0.1.0 -> 0.1.1
npm version minor  # 0.1.0 -> 0.2.0
npm version major  # 0.1.0 -> 1.0.0

# Push mit Tags
git push && git push --tags

# GitHub Release erstellen
# (automatisch via GitHub Actions)
```

### 2. NPM Publish

```bash
# Einmalig: NPM Login
npm login

# Publishen
npm publish

# Beta-Version
npm publish --tag beta
```

### 3. ioBroker Repository

1. Fork von https://github.com/ioBroker/ioBroker.repositories
2. Adapter in `sources-dist.json` eintragen
3. Pull Request erstellen
4. Auf Review warten

## Nützliche Links

- **ioBroker Adapter Dev Docs:** https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterdev.md
- **Volvo API Docs:** https://developer.volvocars.com/apis/connected-vehicle/
- **OAuth2 RFC:** https://datatracker.ietf.org/doc/html/rfc6749
- **Adapter Best Practices:** https://github.com/ioBroker/ioBroker.docs/blob/master/docs/en/dev/adapterpublish.md

## Support

Bei Fragen:
- **ioBroker Forum:** https://forum.iobroker.net/
- **GitHub Discussions:** https://github.com/yourusername/ioBroker.volvo/discussions
- **Discord:** ioBroker Community Server