/**
 * ioBroker Volvo Cars Adapter
 * Volvo Cars API Integration mit Keycloak OAuth2 + PKCE
 */


'use strict';

const utils = require('@iobroker/adapter-core');
const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const OAuthServer = require('./lib/oauth-server');

// Volvo Keycloak OAuth2 & API Endpoints
const AUTH_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth';
const TOKEN_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token';
const API_BASE_URL = 'https://api.volvocars.com/connected-vehicle/v2';
const ENERGY_BASE_URL = 'https://api.volvocars.com/energy/v2';
const LOCATION_BASE_URL = 'https://api.volvocars.com/location';

// Standardwerte für anpassbare Callback-Konfiguration
const DEFAULT_REDIRECT_URI = 'https://localhost:3000/callback';
const DEFAULT_OAUTH_PORT = 3000;
const DEFAULT_OAUTH_BIND_ADDRESS = '0.0.0.0';

class Volvo extends utils.Adapter {
    constructor(options) {
        super({
            ...options,
            name: 'volvo-cars'
        });

        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('message', this.onMessage.bind(this));

        // Interner Status
        this.updateInterval = null;
        this.accessToken = null;
        this.refreshToken = null;
        this.tokenExpiry = null;
        this.vin = null;
        this.apiRequestCount = 0;
        this.lastResetDate = new Date().toDateString();
        this.oauthServer = null;
        this.codeVerifier = null;
        this.codeChallenge = null;
        this.oauthState = null;
    }


    // =====================================================
    // MESSAGE HANDLER (sendTo vom Admin-Button)
    // =====================================================
    async onMessage(obj) {
        this.log.info(`📨 Message empfangen: ${obj.command} von ${obj.from}`);
        
        if (!obj || !obj.command) {
            this.log.warn('Leere Message erhalten');
            return;
        }
    
        try {
            switch (obj.command) {
                case 'startOAuth':
                    	await this.handleStartOAuthMessage(obj);
                    	break;
		case 'testPing':
    			this.log.info('🎉 PING-TEST ERFOLGREICH!');
    			if (obj.callback) {
        			this.sendTo(obj.from, 'testPing', {
            			result: '✅ Adapter antwortet!',
            			success: true
        			}, obj.callback);
    			}
    			break;
                default:
                    this.log.warn(`❓ Unbekannter Befehl: ${obj.command}`);
                    if (obj.callback) {
                        this.sendTo(obj.from, obj.command, {
                            error: `Unbekannter Befehl: ${obj.command}`
                        }, obj.callback);
                    }
                    break;
            }
        } catch (error) {
            this.log.error(`💥 Message Fehler: ${error.message}`);
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, {
                    error: error.message
                }, obj.callback);
            }
        }
    }

    
    // =====================================================
    // OAUTH BUTTON HANDLER (Hauptlogik)
    // =====================================================
    async handleStartOAuthMessage(obj) {
        // 1. Callback PRÜFEN (Button-Spinner!)
        if (!obj.callback) {
            this.log.error("❌ Kein Callback in Message - Button wird endlos drehen!");
            return;
        }
    
        try {
            this.log.info('🔐 OAuth-Flow wird über Admin-Button gestartet...');
    
            // 2. Konfiguration validieren
            if (!this.config.clientId || !this.config.clientSecret) {
                const error = 'Client-ID und Client-Secret müssen konfiguriert sein';
                this.log.error(`❌ ${error}`);
                this.sendTo(obj.from, obj.command, { error }, obj.callback);
                return;
            }
    
            this.log.info('✅ Config OK - starte OAuth Server...');
    
            // 3. Vorherigen OAuth Server sauber stoppen, damit geänderter Port/Pfad/Bind greift
            if (this.oauthServer) {
                this.oauthServer.stop();
                this.oauthServer = null;
            }

            const redirectUri = this.getRedirectUri();
            const oauthPort = this.getOAuthPort();
            const callbackPath = this.getCallbackPath();
            const bindAddress = this.getOAuthBindAddress();
            const tlsOptions = this.config.secure ? await this.loadHttpsCertificates() : null;
            const protocol = tlsOptions ? 'https' : 'http';

            this.oauthServer = new OAuthServer(oauthPort, callbackPath, bindAddress, tlsOptions);
            this.log.info(`🚀 OAuth Callback-Server wird auf ${protocol}://${bindAddress}:${oauthPort}${callbackPath} gestartet...`);
            await this.oauthServer.start();

            // 4. Auth-URL generieren (mit PKCE + state) und für manuellen Fallback persistieren
            const authUrl = this.getAuthorizationUrl();
            await this.persistPendingOAuth();
            this.log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
            this.log.info(`🔗 OAuth-Flow gestartet! Redirect URI: ${redirectUri}`);
            this.log.info(`💡 WICHTIG: Beim Volvo ID Login "Remember me" anhaken (90d idle / 180d max statt 60min / 12h)!`);
            this.log.info(`💡 Fallback: Falls der Browser-Callback fehlschlägt, kopiere die komplette Redirect-URL in "Manuelle Callback-URL" und speichere.`);
            this.log.info(`Auth-URL: ${authUrl}`);
            this.log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

            // 5. HTML-Antwort sofort zurücksenden (Button-Feedback!)
            const message = `<div style="margin-top: 15px; padding: 15px; 
                             background: linear-gradient(135deg, #e3f2fd 0%, #bbdefb 100%); 
                             border-left: 5px solid #2196f3; border-radius: 8px; 
                             box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                <div style="font-weight: bold; color: #1976d2; margin-bottom: 8px;">
                    🔑 <strong>Volvo OAuth2 Authentifizierung (Keycloak + PKCE)</strong>
                </div>
                <div style="margin-bottom: 10px; color: #424242;">
                    Klicke auf den Link, um dich bei Volvo anzumelden (bitte <strong>&bdquo;Remember me&ldquo;</strong> anhaken!):
                </div>
                <a href="${authUrl}" target="_blank" rel="noopener noreferrer" 
                   style="display: inline-block; padding: 10px 15px; background: #1976d2; 
                          color: white; text-decoration: none; border-radius: 6px; 
                          font-weight: 500; word-break: break-all; max-width: 100%; 
                          box-shadow: 0 2px 4px rgba(25,118,210,0.3);">
                    📱 Volvo Authentifizierung starten
                </a>
                <div style="margin-top: 12px; padding: 8px; background: rgba(76,175,80,0.1); 
                            border-radius: 4px; font-size: 13px; color: #2e7d32;">
                    <em>✅ Callback: ${redirectUri} (lokal: ${bindAddress}:${oauthPort}${callbackPath})</em>
                </div>
            </div>`;

            // 6. Callback JETZT aufrufen (Spinner stoppt!)
            this.sendTo(obj.from, obj.command, {
                result: message,
                authUrl: authUrl
            }, obj.callback);

            // 7. Im Hintergrund auf Code warten (5min Timeout) und State prüfen
            this.log.info('⏳ Warte im Hintergrund auf Authorization Code (5min)...');

            this.oauthServer.waitForCode(300000, this.oauthState)
                .then(async (code) => {
                    this.log.info('🎉 Authorization Code empfangen! → Token-Exchange...');
                    try {
                        await this.exchangeAuthorizationCode(code);
                        this.log.info('✅ OAuth-Flow vollständig erfolgreich!');
                    } catch (exchangeError) {
                        this.log.error(`💥 Token-Exchange fehlgeschlagen: ${exchangeError.message}`);
                    }
                })
                .catch((waitError) => {
                    this.log.error(`⏰ OAuth-Timeout oder Fehler: ${waitError.message}`);
                });

        } catch (error) {
            this.log.error(`💥 OAuth-Start fehlgeschlagen: ${error.message}`);
            this.log.error(`Stack: ${error.stack}`);

            // Auch bei Fehler: Callback aufrufen!
            this.sendTo(obj.from, obj.command, {
                error: `OAuth-Start fehlgeschlagen: ${error.message}`
            }, obj.callback);
        }
    }

    /**
     * Adapter wird gestartet
     * *** FIX: Adapter läuft auch OHNE Refresh Token weiter ***
     */
    async onReady() {
        this.log.info('Volvo Adapter wird gestartet...');
    
        // Konfiguration prüfen
        if (!this.config.clientId || !this.config.clientSecret || !this.config.vccApiKey) {
            this.log.error('Client ID, Client Secret und VCC API Key sind erforderlich!');
            this.log.warn('Bitte konfiguriere die Credentials im Admin-Interface');
            await this.setStateAsync('info.connection', false, true);
            // *** WICHTIG: NICHT RETURNEN - Adapter muss weiterlaufen für Config-Änderungen ***
            return;
        }
    
        // Info States erstellen
        await this.setObjectNotExistsAsync('info', {
            type: 'channel',
            common: { name: 'Adapter Information' },
            native: {}
        });
    
        await this.setObjectNotExistsAsync('info.connection', {
            type: 'state',
            common: {
                name: 'Verbindungsstatus',
                type: 'boolean',
                role: 'indicator.connected',
                read: true,
                write: false
            },
            native: {}
        });
    
        await this.setObjectNotExistsAsync('info.api_requests', {
            type: 'state',
            common: {
                name: 'API Anfragen heute',
                type: 'number',
                role: 'value',
                read: true,
                write: false,
                unit: 'requests'
            },
            native: {}
        });
    
        // Manueller Callback-URL-Fallback prüfen (vor startOAuth!)
        const manualCallbackUrl = typeof this.config.manualCallbackUrl === 'string'
            ? this.config.manualCallbackUrl.trim()
            : '';
        let manualAuthCompleted = false;

        if (manualCallbackUrl) {
            this.log.info('Manuelle Callback-URL erkannt - verarbeite Authorization Code...');
            this.codeVerifier = this.config.pendingCodeVerifier || null;
            this.oauthState = this.config.pendingOAuthState || null;

            if (!this.codeVerifier) {
                this.log.error('Kein aktiver OAuth-Flow (PKCE Code Verifier fehlt). Bitte zuerst "OAuth-Flow starten" aktivieren, dann Callback-URL einfügen.');
                await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                    native: { manualCallbackUrl: '' }
                });
                await this.setStateAsync('info.connection', false, true);
                return;
            }

            try {
                const parsed = OAuthServer.parseCallbackInput(manualCallbackUrl, this.oauthState);
                await this.exchangeAuthorizationCode(parsed.code);
                await this.clearPendingOAuth();
                manualAuthCompleted = true;
                this.log.info('✅ Manuelle OAuth-Authentifizierung erfolgreich abgeschlossen!');
            } catch (error) {
                this.log.error(`Manuelle Callback-URL konnte nicht verarbeitet werden: ${error.message}`);
                await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                    native: { manualCallbackUrl: '' }
                });
                await this.setStateAsync('info.connection', false, true);
                return;
            }
        }

        // OAuth2 Authentifizierung oder normaler Betrieb
        if (this.config.startOAuth && !manualAuthCompleted) {
            // OAuth-Flow starten
            await this.startOAuthFlow();
        } else if (this.refreshToken || this.config.refreshToken) {
            this.log.info('Refresh Token gefunden - starte normalen Betrieb');

            // Token aus Konfiguration laden (falls nicht gerade frisch über manuellen Fallback gesetzt)
            if (!manualAuthCompleted) {
                this.refreshToken = this.config.refreshToken;
                this.accessToken = this.config.accessToken;
                this.tokenExpiry = this.config.tokenExpiry ? new Date(this.config.tokenExpiry) : null;
            }
    
            this.log.debug(`Refresh Token vorhanden: ${this.refreshToken ? 'JA' : 'NEIN'}`);
            this.log.debug(`Access Token vorhanden: ${this.accessToken ? 'JA' : 'NEIN'}`);
            this.log.debug(`Token Expiry: ${this.tokenExpiry ? this.tokenExpiry.toISOString() : 'KEINE'}`);
    
            // Token erneuern wenn abgelaufen
            if (!this.accessToken || !this.tokenExpiry || this.tokenExpiry < new Date()) {
                this.log.info('Access Token ist abgelaufen oder fehlt - erneuere...');
                const success = await this.refreshAccessToken();
                
                if (!success) {
                    this.log.error('Token-Refresh fehlgeschlagen. Adapter läuft weiter - bitte neu authentifizieren.');
                    this.log.error('Verwende den OAuth-Button im Admin-Interface.');
                    await this.setStateAsync('info.connection', false, true);
                    // *** NICHT RETURNEN - Adapter läuft weiter und wartet auf OAuth ***
                    return;
                }
            } else {
                this.log.info('Access Token ist noch gültig');
            }
    
            // VIN ermitteln wenn nicht konfiguriert
            if (!this.config.vin) {
                await this.discoverVehicles();
            } else {
                this.vin = this.config.vin;
            }
    
            if (this.vin) {
                // Fahrzeug-Objekte erstellen
                await this.createVehicleObjects();
    
                // Erste Datenabfrage
                await this.updateVehicleData();
    
                // Periodische Updates starten
                const interval = (this.config.updateInterval || 300) * 1000;
                this.updateInterval = setInterval(() => {
                    this.updateVehicleData();
                }, interval);
    
                this.log.info(`Adapter bereit. Updates alle ${this.config.updateInterval || 300} Sekunden.`);
                await this.setStateAsync('info.connection', true, true);
            } else {
                this.log.error('Keine VIN gefunden! Bitte VIN in Konfiguration eintragen.');
                await this.setStateAsync('info.connection', false, true);
            }
    
            // Täglichen Counter-Reset planen
            this.scheduleCounterReset();
    
        } else {
            // *** KEIN REFRESH TOKEN - Adapter läuft im "Wartezustand" ***
            this.log.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
            this.log.warn('Keine Authentifizierung vorhanden!');
            this.log.warn('');
            this.log.warn('SO AUTHENTIFIZIERST DU DICH:');
            this.log.warn('1. Öffne das Admin-Interface');
            this.log.warn('2. Gehe zur Adapter-Konfiguration (volvo-cars)');
            this.log.warn('3. Tab "Credentials" öffnen');
            this.log.warn('4. Redirect URI / Port prüfen & "OAuth-Flow starten" aktivieren');
            this.log.warn('5. Folge dem Link zur Authentifizierung bei Volvo ("Remember me" anhaken!)');
            this.log.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

            await this.setStateAsync('info.connection', false, true);
            
            // *** ADAPTER LÄUFT WEITER und wartet auf OAuth-Button ***
            this.log.info('Adapter läuft und wartet auf OAuth-Authentifizierung...');
        }
    }


    /**
     * Liefert und validiert die konfigurierte Redirect URI
     */
    getRedirectUri() {
        const uri = (this.config.redirectUri || DEFAULT_REDIRECT_URI).trim();
        let parsed;
        try {
            parsed = new URL(uri);
        } catch {
            throw new Error(`Ungültige Redirect URI: "${uri}"`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error(`Ungültiges Protokoll in Redirect URI: "${parsed.protocol}" (nur http: oder https: erlaubt)`);
        }
        return uri;
    }

    /**
     * Extrahiert den Callback-Pfad aus der Redirect URI
     */
    getCallbackPath() {
        return new URL(this.getRedirectUri()).pathname || '/callback';
    }

    /**
     * Liefert den lokalen Port für den OAuth-Callback-Server
     */
    getOAuthPort() {
        const configuredPort = Number(this.config.oauthPort);
        if (this.config.oauthPort !== undefined && this.config.oauthPort !== '' && Number.isInteger(configuredPort) && configuredPort >= 1 && configuredPort <= 65535) {
            return configuredPort;
        }
        const parsedPort = Number(new URL(this.getRedirectUri()).port);
        if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
            return parsedPort;
        }
        return DEFAULT_OAUTH_PORT;
    }

    /**
     * Liefert die lokale Bind-Adresse für den OAuth-Callback-Server
     */
    getOAuthBindAddress() {
        return (this.config.oauthBindAddress || DEFAULT_OAUTH_BIND_ADDRESS).trim() || DEFAULT_OAUTH_BIND_ADDRESS;
    }

    /**
     * Lädt TLS-Zertifikate aus der ioBroker-Zertifikatsverwaltung (system.certificates / Let's Encrypt Collection)
     */
    async loadHttpsCertificates() {
        const resolveCertValue = (val) => {
            if (typeof val !== 'string') {
                return '';
            }
            const trimmed = val.trim();
            if (!trimmed) {
                return '';
            }
            if (trimmed.startsWith('-----BEGIN')) {
                return trimmed;
            }
            if (fs.existsSync(trimmed)) {
                return fs.readFileSync(trimmed, 'utf8');
            }
            return trimmed;
        };

        const certPublicName = this.config.certPublic || 'defaultPublic';
        const certPrivateName = this.config.certPrivate || 'defaultPrivate';
        const certChainedName = this.config.certChained || '';
        const leCollection = this.config.leCollection;

        let key = '';
        let cert = '';
        let ca = '';

        // 1. Optional: Let's Encrypt / ACME Collection direkt aus system.certificates
        if (typeof leCollection === 'string' && leCollection && leCollection !== 'false') {
            const sysCertObj = await this.getForeignObjectAsync('system.certificates');
            const collection = sysCertObj?.native?.collections?.[leCollection];
            if (collection) {
                key = resolveCertValue(collection.key);
                cert = resolveCertValue(collection.cert);
                ca = resolveCertValue(collection.ca);
            }
        }

        // 2. Standard-Helper des ioBroker Adapter-Cores (getCertificatesAsync)
        if ((!key || !cert) && typeof this.getCertificatesAsync === 'function') {
            try {
                const res = await this.getCertificatesAsync(certPublicName, certPrivateName, certChainedName);
                const certs = Array.isArray(res) ? res[0] : res;
                if (certs) {
                    key = key || resolveCertValue(certs.key || certs.certPrivate);
                    cert = cert || resolveCertValue(certs.cert || certs.certPublic);
                    ca = ca || resolveCertValue(certs.ca || certs.certChained);
                }
            } catch (err) {
                this.log.debug(`getCertificatesAsync fehlgeschlagen: ${err.message}`);
            }
        }

        // 3. Fallback: direktes Lesen aus system.certificates
        if (!key || !cert) {
            const sysCertObj = await this.getForeignObjectAsync('system.certificates');
            const stored = sysCertObj?.native?.certificates || {};
            key = key || resolveCertValue(stored[certPrivateName]);
            cert = cert || resolveCertValue(stored[certPublicName]);
            ca = ca || resolveCertValue(stored[certChainedName]);
        }

        if (!key || !cert) {
            throw new Error(
                'HTTPS-Zertifikate konnten nicht geladen werden. Bitte wähle gültige Zertifikate unter ' +
                '"Systemeinstellungen → Zertifikate" (und in den Adapter-Credentials) oder deaktiviere HTTPS, ' +
                'falls ein Reverse Proxy HTTPS davor übernimmt.'
            );
        }

        return {
            key,
            cert,
            ...(ca ? { ca } : {})
        };
    }

    /**
     * Speichert PKCE codeVerifier & CSRF state persistent für den manuellen Callback-URL-Fallback
     */
    async persistPendingOAuth() {
        await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
            native: {
                pendingCodeVerifier: this.codeVerifier || '',
                pendingOAuthState: this.oauthState || ''
            }
        });
    }

    /**
     * Löscht temporäre OAuth-Zustandsdaten nach erfolgreichem Token-Austausch
     */
    async clearPendingOAuth() {
        await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
            native: {
                pendingCodeVerifier: '',
                pendingOAuthState: '',
                manualCallbackUrl: '',
                startOAuth: false
            }
        });
    }

    /**
     * Generiert PKCE Code Verifier und Challenge
     */
    generatePKCE() {
        // Code Verifier: 43-128 Zeichen, base64url encoded
        this.codeVerifier = crypto.randomBytes(32).toString('base64url');

        // Code Challenge: SHA256 Hash des Verifiers, base64url encoded ohne Padding
        this.codeChallenge = crypto
            .createHash('sha256')
            .update(this.codeVerifier)
            .digest('base64url');

        this.log.debug(`PKCE Code Verifier generiert (Länge: ${this.codeVerifier.length})`);
        this.log.debug(`PKCE Code Challenge generiert (Länge: ${this.codeChallenge.length})`);
    }

    /**
     * Generiert die Authorization URL für OAuth2 (Keycloak + PKCE + state)
     */
    getAuthorizationUrl() {
        // PKCE & CSRF state generieren
        this.generatePKCE();
        this.oauthState = crypto.randomBytes(16).toString('hex');

        const params = new URLSearchParams({
            response_type: 'code',
            client_id: this.config.clientId,
            redirect_uri: this.getRedirectUri(),
            scope: this.getScopes().join(' '),
            state: this.oauthState,
            code_challenge: this.codeChallenge,
            code_challenge_method: 'S256'
        });
        return `${AUTH_URL}?${params.toString()}`;
    }

    /**
     * Definiert die benötigten OAuth2 Scopes basierend auf Konfiguration
     * Strukturiert nach Volvo Developer Portal API-Kategorien
     */
    getScopes() {
        const scopes = [];

        const scopeMapping = {
            // OpenID Connect (Basis)
            'scope_openid': 'openid',

            // Connected Vehicle API
            'scope_conve_battery_charge_level': 'conve:battery_charge_level',
            'scope_conve_brake_status': 'conve:brake_status',
            'scope_conve_climatization_start_stop': 'conve:climatization_start_stop',
            'scope_conve_command_accessibility': 'conve:command_accessibility',
            'scope_conve_commands': 'conve:commands',
            'scope_conve_connectivity_status': 'conve:connectivity_status',
            'scope_conve_diagnostics_engine_status': 'conve:diagnostics_engine_status',
            'scope_conve_diagnostics_workshop': 'conve:diagnostics_workshop',
            'scope_conve_doors_status': 'conve:doors_status',
            'scope_conve_engine_start_stop': 'conve:engine_start_stop',
            'scope_conve_engine_status': 'conve:engine_status',
            'scope_conve_environment': 'conve:environment',
            'scope_conve_fuel_status': 'conve:fuel_status',
            'scope_conve_honk_flash': 'conve:honk_flash',
            'scope_conve_lock': 'conve:lock',
            'scope_conve_lock_status': 'conve:lock_status',
            'scope_conve_navigation': 'conve:navigation',
            'scope_conve_odometer_status': 'conve:odometer_status',
            'scope_conve_trip_statistics': 'conve:trip_statistics',
            'scope_conve_tyre_status': 'conve:tyre_status',
            'scope_conve_unlock': 'conve:unlock',
            'scope_conve_vehicle_relation': 'conve:vehicle_relation',
            'scope_conve_warnings': 'conve:warnings',
            'scope_conve_windows_status': 'conve:windows_status',

            // Energy API
            'scope_energy_capability_read': 'energy:capability:read',
            'scope_energy_state_read': 'energy:state:read',

            // Energy Device API
            'scope_energy_device_user_id_token_readwrite': 'energy_device:user_id_token:readwrite',
            'scope_energy_device_wallbox_read': 'energy_device:wallbox:read',
            'scope_energy_device_wallbox_write': 'energy_device:wallbox:write',
            'scope_energy_device_wallbox_control': 'energy_device:wallbox:control',

            // Location API
            'scope_location_read': 'location:read'
        };

        // Sammle aktivierte Scopes aus Konfiguration
        for (const [configKey, apiScope] of Object.entries(scopeMapping)) {
            if (this.config[configKey] === true) {
                scopes.push(apiScope);
            }
        }

        // Nur openid ist als Basis-Scope erforderlich
        if (!scopes.includes('openid')) {
            scopes.unshift('openid');
        }

        this.log.info(`Verwendete Scopes (${scopes.length}): ${scopes.join(', ')}`);

        return scopes;
    }

    /**
     * Startet den OAuth-Flow mit lokalem Callback-Server
     */
    async startOAuthFlow() {
        try {
            if (this.oauthServer) {
                this.oauthServer.stop();
                this.oauthServer = null;
            }

            const redirectUri = this.getRedirectUri();
            const oauthPort = this.getOAuthPort();
            const callbackPath = this.getCallbackPath();
            const bindAddress = this.getOAuthBindAddress();
            const tlsOptions = this.config.secure ? await this.loadHttpsCertificates() : null;
            const protocol = tlsOptions ? 'https' : 'http';

            this.log.info('Starte OAuth-Flow (Keycloak + PKCE)...');
            this.log.info(`Redirect URI: ${redirectUri}`);
            this.log.info(`Lokaler Callback-Server: ${protocol}://${bindAddress}:${oauthPort}${callbackPath}`);

            // OAuth Server starten
            this.oauthServer = new OAuthServer(oauthPort, callbackPath, bindAddress, tlsOptions);

            const authUrl = this.getAuthorizationUrl();
            await this.persistPendingOAuth();
            this.log.info('═══════════════════════════════════════════════════════');
            this.log.info('WICHTIG: Öffne diese URL in deinem Browser:');
            this.log.info(authUrl);
            this.log.info('💡 TIPP: Beim Volvo ID Login "Remember me" anhaken!');
            this.log.info('   Ohne "Remember me": 60 Min Idle / 12 Std Max');
            this.log.info('   Mit  "Remember me": 90 Tage Idle / 180 Tage Max');
            this.log.info('💡 FALLBACK: Falls der Browser-Callback fehlschlägt, die komplette');
            this.log.info('   Redirect-URL (https://...?state=...&code=...) im Admin unter');
            this.log.info('   "Manuelle Callback-URL (Fallback)" einfügen und Speichern.');
            this.log.info('═══════════════════════════════════════════════════════');

            // Warte auf Code (5 Minuten Timeout) mit State-Prüfung
            this.log.info('Warte auf Authorization Code...');
            const code = await this.oauthServer.waitForCode(300000, this.oauthState);

            this.log.info('Authorization Code empfangen! Tausche gegen Tokens...');

            // Code gegen Tokens tauschen
            await this.exchangeAuthorizationCode(code);

            // OAuth-Flow Flag & temporäre PKCE/State-Daten zurücksetzen
            await this.clearPendingOAuth();

            this.log.info('✅ OAuth-Flow erfolgreich abgeschlossen!');

        } catch (error) {
            this.log.error(`OAuth-Flow fehlgeschlagen: ${error.message}`);
            if (this.oauthServer) {
                this.oauthServer.stop();
            }
        }
    }

    /**
     * Tauscht Authorization Code gegen Tokens
     */
    async exchangeAuthorizationCode(code) {
        try {
            const params = new URLSearchParams({
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: this.getRedirectUri(),
                code_verifier: this.codeVerifier
            });

            const response = await axios.post(TOKEN_URL, params.toString(), {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Authorization': 'Basic ' + Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')
                }
            });

            this.accessToken = response.data.access_token;
            this.refreshToken = response.data.refresh_token;
            this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);

            this.log.info('Tokens erfolgreich erhalten!');
            this.log.debug(`Access Token: ${this.accessToken.substring(0, 20)}...`);
            this.log.debug(`Refresh Token: ${this.refreshToken ? this.refreshToken.substring(0, 20) + '...' : 'KEINER'}`);
            this.log.debug(`Token Expiry: ${this.tokenExpiry.toISOString()}`);

            // Tokens persistent speichern & temporäre PKCE/State-Daten zurücksetzen
            await this.saveTokensToConfig();
            await this.clearPendingOAuth();

            // PKCE & State Daten löschen nach erfolgreicher Verwendung
            this.codeVerifier = null;
            this.codeChallenge = null;
            this.oauthState = null;

            this.log.info('OAuth2 Authentifizierung erfolgreich!');
        } catch (error) {
            this.log.error(`Fehler bei Token-Austausch: ${error.message}`);
            if (error.response) {
                this.log.error(`Status: ${error.response.status}`);
                this.log.error(`Response Data: ${JSON.stringify(error.response.data)}`);
            }
            throw error;
        }
    }

     /**
     * *** NEU: Speichert Tokens persistent in der Konfiguration ***
     */
    async saveTokensToConfig() {
        try {
            this.log.info('Speichere Tokens in Konfiguration...');
            
            await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                native: {
                    accessToken: this.accessToken,
                    refreshToken: this.refreshToken,
                    tokenExpiry: this.tokenExpiry.toISOString()
                }
            });
            
            this.log.info('Tokens erfolgreich gespeichert');
            this.log.debug(`Refresh Token gespeichert: ${this.refreshToken ? 'JA' : 'NEIN'}`);
        } catch (error) {
            this.log.error(`Fehler beim Speichern der Tokens: ${error.message}`);
        }
    }


     /**
     * Erneuert Access Token mit Refresh Token
     * *** FIX: Gibt Boolean zurück für Erfolg/Fehler ***
     */
    async refreshAccessToken() {
        try {
            this.log.debug('Erneuere Access Token...');
            this.log.debug(`Verwende Refresh Token: ${this.refreshToken ? this.refreshToken.substring(0, 20) + '...' : 'KEINER'}`);

            if (!this.refreshToken) {
                this.log.error('Kein Refresh Token vorhanden!');
                return false;
            }

            const params = new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: this.refreshToken
            });

            const response = await axios.post(TOKEN_URL, params.toString(), {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Authorization': 'Basic ' + Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')
                }
            });

            this.accessToken = response.data.access_token;
            this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);

            // *** WICHTIG: Auch neuen Refresh Token speichern wenn vorhanden ***
            if (response.data.refresh_token) {
                this.refreshToken = response.data.refresh_token;
                this.log.debug('Neuer Refresh Token erhalten');
            }

            // Neue Tokens speichern
            await this.saveTokensToConfig();

            this.log.info('Access Token erfolgreich erneuert');
            return true;
            
        } catch (error) {
            this.log.error(`Fehler beim Token-Refresh: ${error.message}`);
            
            const status = error.response?.status;
            if (status === 400 || status === 401) {
                this.log.error(`Refresh Token abgelehnt (HTTP ${status})!`);
                if (error.response?.data) {
                    this.log.error(`Response Data: ${JSON.stringify(error.response.data)}`);
                }
                this.log.error('Mögliche Ursachen (Keycloak):');
                this.log.error('1. Client ID / Client Secret falsch (Basic Auth)');
                this.log.error('2. Token widerrufen oder durch Rotation bereits verbraucht');
                this.log.error('3. Session abgelaufen (ohne "Remember me": 60 Min Idle / 12 Std Max; mit "Remember me": 90 Tage Idle / 180 Tage Max)');
                this.log.error('4. Scopes wurden geändert');
                this.log.error('');
                this.log.error('LÖSUNG: Bitte neu authentifizieren!');
                this.log.error('1. Admin UI öffnen -> volvo-cars Konfiguration');
                this.log.error('2. "OAuth-Flow starten" aktivieren und speichern');
                this.log.error('3. URL aus Logs im Browser öffnen und "Remember me" anhaken');

                // Tokens löschen
                this.accessToken = null;
                this.refreshToken = null;
                this.tokenExpiry = null;
            }
            
            await this.setStateAsync('info.connection', false, true);
            return false;
        }
    }


     /**
     * API Request mit automatischem Token-Refresh
     */
    async apiRequest(method, endpoint, data = null, options = {}) {
        // Token erneuern wenn nötig
        if (!this.tokenExpiry || this.tokenExpiry < new Date(Date.now() + 60000)) {
            await this.refreshAccessToken();
        }

        try {
            this.incrementApiCounter();

            let fullUrl;
            if (endpoint.startsWith('v1/vehicles/') && endpoint.includes('/location')) {
                // Location API v1
                fullUrl = `${LOCATION_BASE_URL}/${endpoint}`;
            } else if (endpoint.startsWith('energy/v2/')) {
                // Energy API v2
                fullUrl = `${ENERGY_BASE_URL}/${endpoint.slice('energy/v2/'.length)}`;
            } else {
                // Standard Connected Vehicle API v2
                fullUrl = `${API_BASE_URL}/${endpoint}`;
            }

            const config = {
                method: method,
                url: fullUrl,
                headers: {
                    'Accept': 'application/json',
                    'Authorization': `Bearer ${this.accessToken}`,
                    'vcc-api-key': this.config.vccApiKey,
                    'Content-Type': 'application/json'
                }
            };

            if (data) {
                config.data = data;
            }

            this.log.debug(`API Request: ${method} ${fullUrl}`);
            const response = await axios(config);

            return response.data;
        } catch (error) {
            if (options.silent404 && error.response?.status === 404) {
                this.log.debug(`API Request [${endpoint}]: 404 Resource not found`);
            } else {
                this.log.error(`API Request Fehler [${endpoint}]: ${error.message}`);
                if (error.response) {
                    this.log.error(`Status: ${error.response.status}, Data: ${JSON.stringify(error.response.data)}`);
                }
            }
            throw error;
        }
    }


    /**
     * Erhöht den API Request Counter
     */
    incrementApiCounter() {
        // Counter täglich zurücksetzen
        const today = new Date().toDateString();
        if (this.lastResetDate !== today) {
            this.apiRequestCount = 0;
            this.lastResetDate = today;
        }

        this.apiRequestCount++;
        this.setStateAsync('info.api_requests', this.apiRequestCount, true);

        // Warnung bei Annäherung an Limit
        if (this.apiRequestCount >= 9000 && this.apiRequestCount % 100 === 0) {
            this.log.warn(`API Request Limit wird erreicht: ${this.apiRequestCount}/10000`);
        }
    }

    /**
     * Plant täglichen Counter-Reset
     */
    scheduleCounterReset() {
        const now = new Date();
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
        const timeUntilMidnight = tomorrow - now;

        setTimeout(() => {
            this.apiRequestCount = 0;
            this.setStateAsync('info.api_requests', 0, true);
            this.log.info('API Request Counter wurde zurückgesetzt');
            this.scheduleCounterReset(); // Nächsten Reset planen
        }, timeUntilMidnight);
    }

    /**
     * Ermittelt verfügbare Fahrzeuge
     */
    async discoverVehicles() {
        try {
            const data = await this.apiRequest('GET', 'vehicles');
            if (data && data.data && data.data.length > 0) {
                this.vin = data.data[0];
                this.log.info(`Fahrzeug gefunden: ${this.vin}`);

                // VIN in Konfiguration speichern
                await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                    native: { vin: this.vin }
                });
            }
        } catch (error) {
            this.log.error('Fehler beim Ermitteln der Fahrzeuge');
        }
    }

    /**
     * Erstellt alle Objekte für das Fahrzeug
     */
    async createVehicleObjects() {
        const vin = this.vin;

        // Fahrzeug-Channel
        await this.setObjectNotExistsAsync(vin, {
            type: 'device',
            common: { name: `Volvo ${vin}` },
            native: {}
        });

        // Info
        await this.createChannelObjects(vin, 'info', 'Fahrzeuginformationen', {
            'model': { type: 'string', role: 'text', name: 'Modell' },
            'modelYear': { type: 'number', role: 'value', name: 'Modelljahr' },
            'vin': { type: 'string', role: 'text', name: 'VIN' }
        });

        // Location
        await this.createChannelObjects(vin, 'location', 'Position', {
            'latitude': { type: 'number', role: 'value.gps.latitude', name: 'Breitengrad', unit: '°' },
            'longitude': { type: 'number', role: 'value.gps.longitude', name: 'Längengrad', unit: '°' },
            'heading': { type: 'number', role: 'value.direction', name: 'Richtung', unit: '°' },
            'timestamp': { type: 'string', role: 'date', name: 'Zeitstempel' }
        });

        // Odometer
        await this.createChannelObjects(vin, 'odometer', 'Kilometerstand', {
	    'value': { type: 'number', role: 'value.distance', name: 'Kilometerstand', unit: 'km' },
            'timestamp': { type: 'string', role: 'date', name: 'Zeitstempel' }
        });

        // Tyres (Reifen) ***
        await this.createChannelObjects(vin, 'tyres', 'Reifen', {
            'frontLeft': { type: 'string', role: 'text', name: 'Vorne Links' },
            'frontLeftTimestamp': { type: 'string', role: 'date', name: 'Vorne Links Zeitstempel' },
            'frontRight': { type: 'string', role: 'text', name: 'Vorne Rechts' },
            'frontRightTimestamp': { type: 'string', role: 'date', name: 'Vorne Rechts Zeitstempel' },
            'rearLeft': { type: 'string', role: 'text', name: 'Hinten Links' },
            'rearLeftTimestamp': { type: 'string', role: 'date', name: 'Hinten Links Zeitstempel' },
            'rearRight': { type: 'string', role: 'text', name: 'Hinten Rechts' },
            'rearRightTimestamp': { type: 'string', role: 'date', name: 'Hinten Rechts Zeitstempel' }
        });

        // Fuel
        await this.createChannelObjects(vin, 'fuel', 'Kraftstoff', {
            'amount': { type: 'number', role: 'value.volume', name: 'Kraftstoffmenge', unit: 'l' },
            'amountLevel': { type: 'number', role: 'value.fill', name: 'Füllstand', unit: '%' },
            'distanceToEmpty': { type: 'number', role: 'value.distance', name: 'Reichweite', unit: 'km' }
        });

        // Battery
        await this.createChannelObjects(vin, 'battery', 'Batterie', {
            'chargeLevel': { type: 'number', role: 'value.battery', name: 'Ladestand', unit: '%' },
            'distanceToEmpty': { type: 'number', role: 'value.distance', name: 'Elektrische Reichweite', unit: 'km' },
            'timeToFullyCharged': { type: 'number', role: 'value', name: 'Zeit bis vollgeladen', unit: 'min' },
            'isCharging': { type: 'boolean', role: 'indicator', name: 'Lädt' },
            'chargerConnectionStatus': { type: 'string', role: 'text', name: 'Ladekabel Status' },
            'chargingStatus': { type: 'string', role: 'text', name: 'Ladestatus' },
            'targetChargeLevel': { type: 'number', role: 'value.battery', name: 'Zielladestand', unit: '%' }
        });

        // Doors
        await this.createChannelObjects(vin, 'doors', 'Türen', {
            'frontLeft': { type: 'boolean', role: 'sensor.door', name: 'Vorne Links' },
            'frontRight': { type: 'boolean', role: 'sensor.door', name: 'Vorne Rechts' },
            'rearLeft': { type: 'boolean', role: 'sensor.door', name: 'Hinten Links' },
            'rearRight': { type: 'boolean', role: 'sensor.door', name: 'Hinten Rechts' },
            'hood': { type: 'boolean', role: 'sensor', name: 'Motorhaube' },
            'tailgate': { type: 'boolean', role: 'sensor', name: 'Kofferraum' }
        });

        // Windows
        await this.createChannelObjects(vin, 'windows', 'Fenster', {
            'frontLeft': { type: 'boolean', role: 'sensor.window', name: 'Vorne Links' },
            'frontRight': { type: 'boolean', role: 'sensor.window', name: 'Vorne Rechts' },
            'rearLeft': { type: 'boolean', role: 'sensor.window', name: 'Hinten Links' },
            'rearRight': { type: 'boolean', role: 'sensor.window', name: 'Hinten Rechts' }
        });

        // Lock
        await this.createChannelObjects(vin, 'lock', 'Schloss', {
            'status': { type: 'string', role: 'text', name: 'Status' }
        });

        // Engine
        await this.createChannelObjects(vin, 'engine', 'Motor', {
            'status': { type: 'string', role: 'text', name: 'Status' },
            'hoursToService': { type: 'number', role: 'value', name: 'Stunden bis Service', unit: 'h' }
        });

        // Commands (Buttons)
        await this.createChannelObjects(vin, 'commands', 'Befehle', {
            'lock': { type: 'boolean', role: 'button', name: 'Verriegeln', write: true },
            'climatizationStart': { type: 'boolean', role: 'button', name: 'Klimatisierung Start', write: true },
            'climatizationStop': { type: 'boolean', role: 'button', name: 'Klimatisierung Stop', write: true },
            'flash': { type: 'boolean', role: 'button', name: 'Blinken', write: true },
            'honk': { type: 'boolean', role: 'button', name: 'Hupen', write: true },
            'honkAndFlash': { type: 'boolean', role: 'button', name: 'Hupen & Blinken', write: true },
            'engineStart': { type: 'boolean', role: 'button', name: 'Motor starten', write: true },
            'engineStop': { type: 'boolean', role: 'button', name: 'Motor stoppen', write: true }
        });

        // States subscribieren
        this.subscribeStates(`${vin}.commands.*`);
    }

    /**
     * Hilfsfunktion zum Erstellen von Channel-Objekten
     */
    async createChannelObjects(device, channel, channelName, states) {
        await this.setObjectNotExistsAsync(`${device}.${channel}`, {
            type: 'channel',
            common: { name: channelName },
            native: {}
        });

        for (const [key, config] of Object.entries(states)) {
            await this.setObjectNotExistsAsync(`${device}.${channel}.${key}`, {
                type: 'state',
                common: {
                    name: config.name,
                    type: config.type,
                    role: config.role,
                    read: true,
                    write: config.write || false,
                    unit: config.unit || undefined
                },
                native: {}
            });
        }
    }

    /**
     * Aktualisiert alle Fahrzeugdaten
     */
    async updateVehicleData() {
        if (!this.vin) return;

        try {
            // Location
            await this.updateLocation();

            // Odometer
            await this.updateOdometer();  // *** NEU ***

            // Fuel Status
            await this.updateFuel();

            // Battery & Charging (falls Elektro/Hybrid)
            await this.updateBattery();

            // Doors
            await this.updateDoors();

            // Windows
            await this.updateWindows();

            // Lock Status
            await this.updateLockStatus();

            // Engine Status
            await this.updateEngineStatus();

            // Tyres
            await this.updateTyres();  // *** NEU ***

        } catch (error) {
            this.log.error(`Fehler beim Aktualisieren der Fahrzeugdaten: ${error.message}`);
        }
    }


    async updateLocation() {
        if (!this.config.scope_location_read) {
            this.log.debug('Location-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        
        try {
            // *** Location API v1 - WICHTIG: anderer Endpoint-Pfad! ***
            const data = await this.apiRequest('GET', `v1/vehicles/${this.vin}/location`, null, { silent404: true });
            if (data && data.data) {
                // Gemäß Spezifikation: GeoJSON Feature Format
                if (data.data.geometry && data.data.geometry.coordinates) {
                    const coords = data.data.geometry.coordinates;
                    // GeoJSON Format: [longitude, latitude, altitude?]
                    this.log.debug(`Location aktualisiert: ${coords[1]}, ${coords[0]}`);
                    await this.setStateAsync(`${this.vin}.location.longitude`, coords[0], true);
                    await this.setStateAsync(`${this.vin}.location.latitude`, coords[1], true);
                }
                
                // Properties (heading, timestamp)
                if (data.data.properties) {
                    if (data.data.properties.heading !== undefined) {
                        // Heading kann als String kommen: "129"
                        const heading = parseFloat(data.data.properties.heading);
                        if (!isNaN(heading)) {
                            await this.setStateAsync(`${this.vin}.location.heading`, heading, true);
                        }
                    }
                    if (data.data.properties.timestamp) {
                        await this.setStateAsync(`${this.vin}.location.timestamp`, 
                            data.data.properties.timestamp, true);
                    }
                }
                
            }
        } catch (error) {
            if (error.message.includes('404')) {
                this.log.info('Location nicht verfügbar (404) - Fahrzeug sendet keine GPS-Daten');
                this.log.info('Mögliche Gründe:');
                this.log.info('- Fahrzeug stand länger (>7 Tage)');
                this.log.info('- GPS deaktiviert oder kein Signal');
                this.log.info('- Location-Sharing in Volvo App nicht aktiviert');
            } else if (error.message.includes('403')) {
                this.log.warn('Location Zugriff verweigert (403) - Scope "location:read" fehlt oder nicht autorisiert');
            } else {
                this.log.debug(`Fehler beim Abrufen der Position: ${error.message}`);
            }
        }
    }

    async updateOdometer() {
        if (!this.config.scope_conve_odometer_status) {
            this.log.debug('Odometer-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        
        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/odometer`);
            if (data && data.data && data.data.odometer) {
                // API Format: { "odometer": { "value": 12345, "unit": "km", "timestamp": "..." } }
                const odometer = data.data.odometer;
                
                if (odometer.value !== undefined) {
                    // Wert ist bereits in km, nicht umrechnen
                    await this.setStateAsync(`${this.vin}.odometer.value`, odometer.value, true);
                }
                
                if (odometer.timestamp) {
                    await this.setStateAsync(`${this.vin}.odometer.timestamp`, odometer.timestamp, true);
                }
                
                this.log.debug(`Odometer aktualisiert: ${odometer.value} km`);
            }
        } catch (error) {
            if (error.message.includes('403')) {
                this.log.warn('Odometer Zugriff verweigert (403) - Aktiviere "scope_conve_odometer_status"');
            } else {
                this.log.debug(`Fehler beim Abrufen des Kilometerstands: ${error.message}`);
            }
        }
    }

    async updateTyres() {
        if (!this.config.scope_conve_tyre_status) {
            this.log.debug('Tyres-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        
        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/tyres`);
            if (data && data.data) {
                // API Format: { "frontLeft": { "value": "NO_WARNING", "timestamp": "..." }, ... }
                
                // Front Left
                if (data.data.frontLeft) {
                    if (data.data.frontLeft.value !== undefined) {
                        await this.setStateAsync(`${this.vin}.tyres.frontLeft`, 
                            data.data.frontLeft.value, true);
                    }
                    if (data.data.frontLeft.timestamp) {
                        await this.setStateAsync(`${this.vin}.tyres.frontLeftTimestamp`, 
                            data.data.frontLeft.timestamp, true);
                    }
                }
                
                // Front Right
                if (data.data.frontRight) {
                    if (data.data.frontRight.value !== undefined) {
                        await this.setStateAsync(`${this.vin}.tyres.frontRight`, 
                            data.data.frontRight.value, true);
                    }
                    if (data.data.frontRight.timestamp) {
                        await this.setStateAsync(`${this.vin}.tyres.frontRightTimestamp`, 
                            data.data.frontRight.timestamp, true);
                    }
                }
                
                // Rear Left
                if (data.data.rearLeft) {
                    if (data.data.rearLeft.value !== undefined) {
                        await this.setStateAsync(`${this.vin}.tyres.rearLeft`, 
                            data.data.rearLeft.value, true);
                    }
                    if (data.data.rearLeft.timestamp) {
                        await this.setStateAsync(`${this.vin}.tyres.rearLeftTimestamp`, 
                            data.data.rearLeft.timestamp, true);
                    }
                }
                
                // Rear Right
                if (data.data.rearRight) {
                    if (data.data.rearRight.value !== undefined) {
                        await this.setStateAsync(`${this.vin}.tyres.rearRight`, 
                            data.data.rearRight.value, true);
                    }
                    if (data.data.rearRight.timestamp) {
                        await this.setStateAsync(`${this.vin}.tyres.rearRightTimestamp`, 
                            data.data.rearRight.timestamp, true);
                    }
                }
                
                this.log.debug('Reifenstatus erfolgreich aktualisiert');
            }
        } catch (error) {
            if (error.message.includes('403')) {
                this.log.warn('Tyres Zugriff verweigert (403) - Aktiviere "scope_conve_tyre_status"');
            } else {
                this.log.debug(`Fehler beim Abrufen des Reifenstatus: ${error.message}`);
            }
        }
    }

    async updateFuel() {
        if (!this.config.scope_conve_fuel_status) {
            this.log.debug('Fuel-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        
        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/fuel`);
            if (data && data.data) {
                // Neues Format mit .value
                if (data.data.fuelAmount?.value !== undefined) {
                    await this.setStateAsync(`${this.vin}.fuel.amount`, data.data.fuelAmount.value, true);
                } else if (data.data.fuelAmount !== undefined) {
                    // Altes Format (direkter Wert)
                    await this.setStateAsync(`${this.vin}.fuel.amount`, data.data.fuelAmount, true);
                }
                
                if (data.data.fuelAmountLevel?.value !== undefined) {
                    await this.setStateAsync(`${this.vin}.fuel.amountLevel`, data.data.fuelAmountLevel.value, true);
                } else if (data.data.fuelAmountLevel !== undefined) {
                    await this.setStateAsync(`${this.vin}.fuel.amountLevel`, data.data.fuelAmountLevel, true);
                }

                // *** WICHTIG: Fuel-Endpoint kann bei Hybrid auch Battery-Daten liefern ***
                if (data.data.batteryChargeLevel?.value !== undefined) {
                    this.log.debug('Fuel-Endpoint liefert Battery-Daten - speichere in Battery-States');
                    await this.setStateAsync(`${this.vin}.battery.chargeLevel`, data.data.batteryChargeLevel.value, true);
                }
            }
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen des Kraftstoffstands: ${error.message}`);
        }
    }


    async updateBattery() {
        if (!this.config.scope_energy_state_read) {
            this.log.debug('Battery-Updates übersprungen: Scope "energy:state:read" nicht aktiviert');
            return;
        }

        try {
            const data = await this.apiRequest('GET', `energy/v2/vehicles/${this.vin}/state`, null, { silent404: true });
            const state = data?.data || data;
            if (!state || typeof state !== 'object') {
                return;
            }

            const getOkValue = (res) => (res && res.status === 'OK' && res.value !== undefined ? res.value : undefined);

            const chargeLevel = getOkValue(state.batteryChargeLevel);
            if (chargeLevel !== undefined) {
                await this.setStateAsync(`${this.vin}.battery.chargeLevel`, chargeLevel, true);
            }

            const electricRange = getOkValue(state.electricRange);
            if (electricRange !== undefined) {
                const unit = state.electricRange?.unit;
                const rangeKm = unit === 'm' ? electricRange / 1000 : electricRange;
                await this.setStateAsync(`${this.vin}.battery.distanceToEmpty`, rangeKm, true);
            }

            const timeToTarget = getOkValue(state.estimatedChargingTimeToTargetBatteryChargeLevel);
            if (timeToTarget !== undefined) {
                await this.setStateAsync(`${this.vin}.battery.timeToFullyCharged`, timeToTarget, true);
            }

            const chargingStatus = getOkValue(state.chargingStatus);
            if (chargingStatus !== undefined) {
                await this.setStateAsync(`${this.vin}.battery.chargingStatus`, chargingStatus, true);
                await this.setStateAsync(`${this.vin}.battery.isCharging`, chargingStatus === 'CHARGING', true);
            }

            const chargerConnectionStatus = getOkValue(state.chargerConnectionStatus);
            if (chargerConnectionStatus !== undefined) {
                await this.setStateAsync(`${this.vin}.battery.chargerConnectionStatus`, chargerConnectionStatus, true);
            }

            const targetChargeLevel = getOkValue(state.targetBatteryChargeLevel);
            if (targetChargeLevel !== undefined) {
                await this.setStateAsync(`${this.vin}.battery.targetChargeLevel`, targetChargeLevel, true);
            }

            this.log.debug('Energy API v2 Batteriestatus aktualisiert');
        } catch (error) {
            if (error.response?.status === 404 || error.message.includes('404')) {
                this.log.debug('Energy API v2 State nicht verfügbar (404) - Vermutlich kein Elektro/Hybrid Fahrzeug');
            } else {
                this.log.debug(`Fehler beim Abrufen des Batteriestands: ${error.message}`);
            }
        }
    }


    async updateDoors() {
        if (!this.config.scope_conve_doors_status) {
            this.log.debug('Doors-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        
        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/doors`);
            if (data && data.data) {
                // *** FIX: Extrahiere .value aus Objekten ***
                const getValue = (obj) => obj?.value || obj;
                
                await this.setStateAsync(`${this.vin}.doors.frontLeft`, 
                    getValue(data.data.frontLeftDoor) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.doors.frontRight`, 
                    getValue(data.data.frontRightDoor) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.doors.rearLeft`, 
                    getValue(data.data.rearLeftDoor) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.doors.rearRight`, 
                    getValue(data.data.rearRightDoor) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.doors.hood`, 
                    getValue(data.data.hood) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.doors.tailgate`, 
                    getValue(data.data.tailgate) === 'OPEN', true);
                    
                this.log.debug('Türstatus erfolgreich aktualisiert');
            }
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen des Türstatus: ${error.message}`);
        }
    }


    async updateWindows() {
        if (!this.config.scope_conve_windows_status) {
            this.log.debug('Windows-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/windows`);
            if (data && data.data) {
                // *** FIX: Extrahiere .value aus Objekten ***
                const getValue = (obj) => obj?.value || obj;
                
                await this.setStateAsync(`${this.vin}.windows.frontLeft`, 
                    getValue(data.data.frontLeftWindow) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.windows.frontRight`, 
                    getValue(data.data.frontRightWindow) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.windows.rearLeft`, 
                    getValue(data.data.rearLeftWindow) === 'OPEN', true);
                await this.setStateAsync(`${this.vin}.windows.rearRight`, 
                    getValue(data.data.rearRightWindow) === 'OPEN', true);
            }
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen des Fensterstatus: ${error.message}`);
        }
    }

    async updateLockStatus() {
        if (!this.config.scope_conve_lock_status) {
            this.log.debug('Lock-Updates übersprungen: Scope nicht aktiviert');
            return;
        }
        
        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/doors`);
            if (data && data.data && data.data.centralLock) {
                // *** FIX: Extrahiere .value ***
                const lockStatus = data.data.centralLock.value || data.data.centralLock;
                await this.setStateAsync(`${this.vin}.lock.status`, lockStatus, true);
                
                this.log.info(`Lock-Status aktualisiert: ${lockStatus}`);
            }
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen des Schlossstatus: ${error.message}`);
        }
    }


    async updateEngineStatus() {
        if (!this.config.scope_conve_engine_status) {
            this.log.debug('Engine-Updates übersprungen: Scope nicht aktiviert');
            return;
        }

        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/engine-status`);
            if (data && data.data) {
                // *** FIX: Extrahiere .value ***
                const engineStatus = data.data.engineStatus.value || data.data.engineStatus;
                await this.setStateAsync(`${this.vin}.engine.status`, engineStatus, true);
            }
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen des Motorstatus: ${error.message}`);
        }
    }

    /**
    * State-Änderungen behandeln
    */
    async onStateChange(id, state) {
        if (!state || state.ack) return;

        // Nur Commands behandeln
        if (!id.includes('.commands.')) return;

        const command = id.split('.').pop();
        this.log.info(`Befehl ausführen: ${command}`);

        // Prüfe ob erforderliche Berechtigung vorhanden ist
        const requiredScopes = {
            'lock': 'scope_conve_lock',
            'climatizationStart': 'scope_conve_climatization_start_stop',
            'climatizationStop': 'scope_conve_climatization_start_stop',
            'flash': 'scope_conve_honk_flash',
            'honk': 'scope_conve_honk_flash',
            'honkAndFlash': 'scope_conve_honk_flash',
            'engineStart': 'scope_conve_engine_start_stop',
            'engineStop': 'scope_conve_engine_start_stop'
        };

        if (requiredScopes[command] && !this.config[requiredScopes[command]]) {
            this.log.error(`Befehl ${command} nicht erlaubt! Aktiviere '${requiredScopes[command]}' in der Konfiguration.`);
            await this.setStateAsync(id, false, true);
            return;
        }

        try {
            let endpoint;
            switch (command) {
                case 'lock':
                    endpoint = 'commands/lock';
                    break;
                case 'climatizationStart':
                    endpoint = 'commands/climatization-start';
                    break;
                case 'climatizationStop':
                    endpoint = 'commands/climatization-stop';
                    break;
                case 'flash':
                    endpoint = 'commands/flash';
                    break;
                case 'honk':
                    endpoint = 'commands/honk';
                    break;
                case 'honkAndFlash':
                    endpoint = 'commands/honk-and-flash';
                    break;
                case 'engineStart':
                    endpoint = 'commands/engine-start';
                    break;
                case 'engineStop':
                    endpoint = 'commands/engine-stop';
                    break;
                default:
                    this.log.warn(`Unbekannter Befehl: ${command}`);
                    await this.setStateAsync(id, false, true);
                    return;
            }

            this.log.info(`Sende Befehl an Volvo API: ${endpoint}`);
            await this.apiRequest('POST', `vehicles/${this.vin}/${endpoint}`);
            this.log.info(`✅ Befehl ${command} erfolgreich ausgeführt`);

            // State zurücksetzen
            await this.setStateAsync(id, false, true);

            // *** Status-Updates nach Befehl ***
            if (command === 'lock') {
                // Lock-Befehl: Mehrfach Lock-Status abfragen
                this.log.info('Plane Lock-Status Updates: 5s, 10s, 20s');
                
                setTimeout(async () => {
                    try {
                        this.log.info('Lock-Status Update 1/3 (nach 5s)...');
                        await this.updateLockStatus();
                        await this.updateDoors();
                    } catch (err) {
                        this.log.error(`Fehler bei Lock-Status Update 1/3: ${err.message}`);
                    }
                }, 5000);
                
                setTimeout(async () => {
                    try {
                        this.log.info('Lock-Status Update 2/3 (nach 10s)...');
                        await this.updateLockStatus();
                        await this.updateDoors();
                    } catch (err) {
                        this.log.error(`Fehler bei Lock-Status Update 2/3: ${err.message}`);
                    }
                }, 10000);
                
                setTimeout(async () => {
                    try {
                        this.log.info('Lock-Status Update 3/3 (nach 20s)...');
                        await this.updateLockStatus();
                        await this.updateDoors();
                    } catch (err) {
                        this.log.error(`Fehler bei Lock-Status Update 3/3: ${err.message}`);
                    }
                }, 20000);
                
            } else if (command === 'climatizationStart' || command === 'climatizationStop') {
                // Klimatisierung: Keine direkten Status-Endpoints, daher volle Updates
                this.log.info('Aktualisiere alle Daten nach Klimatisierungs-Befehl in 10s...');
                setTimeout(async () => {
                    try {
                        await this.updateVehicleData();
                    } catch (err) {
                        this.log.error(`Fehler bei Daten-Update: ${err.message}`);
                    }
                }, 10000);
                
            } else {
                // Andere Befehle: Einmaliges Update nach 10s
                this.log.info('Aktualisiere Fahrzeugdaten in 10s...');
                setTimeout(async () => {
                    try {
                        await this.updateVehicleData();
                    } catch (err) {
                        this.log.error(`Fehler bei Daten-Update: ${err.message}`);
                    }
                }, 10000);
            }

        } catch (error) {
            this.log.error(`Fehler beim Ausführen von ${command}: ${error.message}`);
            if (error.response) {
                this.log.error(`Status: ${error.response.status}`);
                this.log.error(`Data: ${JSON.stringify(error.response.data)}`);
            }
            // State zurücksetzen auch bei Fehler
            await this.setStateAsync(id, false, true);
        }
    }

    /**
     * Adapter wird beendet
     */
    onUnload(callback) {
        try {
            if (this.updateInterval) {
                clearInterval(this.updateInterval);
            }
            if (this.oauthServer) {
                this.oauthServer.stop();
            }
            this.setStateAsync('info.connection', false, true);
            callback();
        } catch (e) {
            callback();
        }
    }


}

// @ts-ignore
if (require.main !== module) {
    module.exports = (options) => new Volvo(options);
} else {
    new Volvo();
}
