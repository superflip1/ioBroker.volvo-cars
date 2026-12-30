/**
 * ioBroker Volvo Cars Adapter
 * Volvo Cars API Integration mit Keycloak OAuth2 + PKCE
 */


'use strict';

const utils = require('@iobroker/adapter-core');
const axios = require('axios');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const OAuthServer = require('./lib/oauth-server');

// Volvo Keycloak OAuth2 & API Endpoints
const AUTH_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth';
const TOKEN_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token';
const API_BASE_URL = 'https://api.volvocars.com/connected-vehicle/v2';
const ENERGY_BASE_URL = 'https://api.volvocars.com/energy/v2';
const LOCATION_BASE_URL = 'https://api.volvocars.com/location';

// Zentrale Konfiguration (AP-20: keine Magic Numbers)
const CONFIG = {
    HTTP_TIMEOUT_MS: 15000,
    OAUTH_TIMEOUT_MS: 300000,
    PENDING_OAUTH_TTL_MS: 900000,
    TOKEN_REFRESH_BUFFER_MS: 60000,
    DEFAULT_UPDATE_INTERVAL_SEC: 300,
    MIN_UPDATE_INTERVAL_SEC: 60,
    MAX_UPDATE_INTERVAL_SEC: 3600,
    COMMAND_COOLDOWN_MS: 5000,
    LOCK_FOLLOWUP_DELAYS_MS: [5000, 10000, 20000],
    COMMAND_FOLLOWUP_DELAY_MS: 10000,
    API_RATE_LIMIT_DAILY: 10000,
    API_RATE_LIMIT_WARN: 9000,
    RATE_LIMIT_BACKOFF_MS: 60000,
    DEFAULT_REDIRECT_URI: 'https://your-iobroker.example.com:3456/callback',
    DEFAULT_OAUTH_PORT: 3456,
    DEFAULT_OAUTH_BIND_ADDRESS: '0.0.0.0'
};

class Volvo extends utils.Adapter {
    constructor(options) {
        super({
            ...options,
            name: 'volvo-cars'
        });

        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));

        // Interner Status
        this.updateInterval = null;
        this.counterResetTimeout = null;
        this.pendingTimeouts = new Set();
        this.isUpdating = false;
        this.isUnloading = false;
        this.refreshPromise = null;
        this.lastCommandTimestamps = new Map();
        this.rateLimitedUntil = 0;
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
        this.currentAuthUrl = null;
    }


    /**
     * Adapter wird gestartet (läuft auch ohne Refresh Token im Wartezustand weiter)
     */
    async onReady() {
        this.log.info('Volvo Adapter wird gestartet...');

        try {
            // Konfiguration prüfen
            if (!this.config.clientId || !this.config.clientSecret || !this.config.vccApiKey) {
                this.log.error('Client ID, Client Secret und VCC API Key sind erforderlich!');
                this.log.warn('Bitte konfiguriere die Credentials im Admin-Interface');
                await this.setStateAsync('info.connection', false, true);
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
                const pending = await this.loadPendingOAuth();
                this.codeVerifier = pending?.codeVerifier || null;
                this.oauthState = pending?.oauthState || null;

                if (!this.codeVerifier) {
                    this.log.error('Kein aktiver OAuth-Flow (PKCE Code Verifier fehlt oder abgelaufen >15 Min). Bitte zuerst "OAuth-Flow starten" aktivieren, dann Callback-URL einfügen.');
                    await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                        native: { manualCallbackUrl: '' }
                    });
                    await this.setStateAsync('info.connection', false, true);
                    return;
                }

                try {
                    const parsed = OAuthServer.parseCallbackInput(manualCallbackUrl, this.oauthState);
                    await this.exchangeAuthorizationCode(parsed.code);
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
                await this.startOAuthFlow();
            } else if (this.refreshToken || this.config.refreshToken) {
                this.log.info('Refresh Token gefunden - starte normalen Betrieb');

                if (!manualAuthCompleted) {
                    this.refreshToken = this.config.refreshToken;
                    this.accessToken = this.config.accessToken;
                    this.tokenExpiry = this.config.tokenExpiry ? new Date(this.config.tokenExpiry) : null;
                }

                this.log.debug(`Refresh Token vorhanden: ${this.refreshToken ? 'JA' : 'NEIN'}`);
                this.log.debug(`Access Token vorhanden: ${this.accessToken ? 'JA' : 'NEIN'}`);
                this.log.debug(`Token Expiry: ${this.tokenExpiry ? this.tokenExpiry.toISOString() : 'KEINE'}`);

                if (!this.accessToken || !this.tokenExpiry || this.tokenExpiry < new Date()) {
                    this.log.info('Access Token ist abgelaufen oder fehlt - erneuere...');
                    const success = await this.refreshAccessToken();

                    if (!success) {
                        this.log.error('Token-Refresh fehlgeschlagen. Adapter läuft weiter - bitte neu authentifizieren.');
                        this.log.error('Verwende den OAuth-Flow im Admin-Interface.');
                        await this.setStateAsync('info.connection', false, true);
                        return;
                    }
                } else {
                    this.log.info('Access Token ist noch gültig');
                }

                // VIN validieren oder automatisch ermitteln
                const configuredVin = this.config.vin ? String(this.config.vin).trim() : '';
                const validVin = this.normalizeVin(configuredVin);
                if (configuredVin && !validVin) {
                    this.log.warn(`Konfigurierte VIN "${configuredVin}" hat kein gültiges 17-stelliges Format - versuche automatische Erkennung...`);
                    await this.discoverVehicles();
                } else if (!validVin) {
                    await this.discoverVehicles();
                } else {
                    this.vin = validVin;
                }

                if (this.vin) {
                    await this.createVehicleObjects();
                    await this.updateVehicleInfo();
                    await this.updateVehicleData();

                    if (this.updateInterval) {
                        this.clearInterval(this.updateInterval);
                        this.updateInterval = null;
                    }

                    const intervalSec = this.getUpdateIntervalSec();
                    this.updateInterval = this.setInterval(() => {
                        this.updateVehicleData().catch((err) => {
                            this.log.error(`Fehler im Update-Intervall: ${err.message}`);
                        });
                    }, intervalSec * 1000);

                    this.log.info(`Adapter bereit. Updates alle ${intervalSec} Sekunden.`);
                    await this.setStateAsync('info.connection', true, true);
                } else {
                    this.log.error('Keine VIN gefunden! Bitte VIN im Tab "Konfiguration" eintragen.');
                    await this.setStateAsync('info.connection', false, true);
                }

                this.scheduleCounterReset();
            } else {
                this.log.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
                this.log.warn('Keine Authentifizierung vorhanden!');
                this.log.warn('');
                this.log.warn('SO AUTHENTIFIZIERST DU DICH:');
                this.log.warn('1. Öffne das Admin-Interface');
                this.log.warn('2. Gehe zur Adapter-Konfiguration (volvo-cars)');
                this.log.warn('3. Tab "Konfiguration" öffnen');
                this.log.warn('4. Redirect URI / Port prüfen & "OAuth-Flow starten" aktivieren');
                this.log.warn('5. Folge dem Link zur Authentifizierung bei Volvo ("Remember me" anhaken!)');
                this.log.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

                await this.setStateAsync('info.connection', false, true);
                this.log.info('Adapter läuft und wartet auf OAuth-Authentifizierung...');
            }
        } catch (error) {
            this.log.error(`Kritischer Fehler in onReady: ${error.message}`);
            await this.setStateAsync('info.connection', false, true).catch(() => {});
        }
    }


    /**
     * Plant einen verwalteten Timeout, der in onUnload() sauber abgebrochen wird (PP-09, AP-14)
     */
    scheduleTimeout(fn, delayMs) {
        const handle = this.setTimeout(async () => {
            this.pendingTimeouts.delete(handle);
            try {
                await fn();
            } catch (err) {
                this.log.error(`Fehler in geplantem Timer-Task: ${err.message}`);
            }
        }, delayMs);
        this.pendingTimeouts.add(handle);
        return handle;
    }

    /**
     * Liefert und begrenzt das Update-Intervall auf [MIN..MAX] (SEC-05)
     */
    getUpdateIntervalSec() {
        const parsed = Number(this.config.updateInterval);
        if (!Number.isFinite(parsed) || parsed <= 0) {
            return CONFIG.DEFAULT_UPDATE_INTERVAL_SEC;
        }
        return Math.min(Math.max(Math.round(parsed), CONFIG.MIN_UPDATE_INTERVAL_SEC), CONFIG.MAX_UPDATE_INTERVAL_SEC);
    }

    /**
     * Validiert und normalisiert eine 17-stellige VIN (SEC-05)
     */
    normalizeVin(rawVin) {
        if (typeof rawVin !== 'string') {
            return null;
        }
        const cleaned = rawVin.trim().toUpperCase();
        return /^[A-HJ-NPR-Z0-9]{17}$/.test(cleaned) ? cleaned : null;
    }

    /**
     * Liefert und validiert die konfigurierte Redirect URI
     */
    getRedirectUri() {
        const uri = (this.config.redirectUri || CONFIG.DEFAULT_REDIRECT_URI).trim();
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
        return CONFIG.DEFAULT_OAUTH_PORT;
    }

    /**
     * Liefert die lokale Bind-Adresse für den OAuth-Callback-Server
     */
    getOAuthBindAddress() {
        return (this.config.oauthBindAddress || CONFIG.DEFAULT_OAUTH_BIND_ADDRESS).trim() || CONFIG.DEFAULT_OAUTH_BIND_ADDRESS;
    }

    /**
     * Lädt TLS-Zertifikate asynchron aus der ioBroker-Zertifikatsverwaltung (PP-01)
     */
    async loadHttpsCertificates() {
        const resolveCertValue = async (val) => {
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
            try {
                return await fs.promises.readFile(trimmed, 'utf8');
            } catch {
                return trimmed;
            }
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
                key = await resolveCertValue(collection.key);
                cert = await resolveCertValue(collection.cert);
                ca = await resolveCertValue(collection.ca);
            }
        }

        // 2. Standard-Helper des ioBroker Adapter-Cores (getCertificatesAsync)
        if ((!key || !cert) && typeof this.getCertificatesAsync === 'function') {
            try {
                const res = await this.getCertificatesAsync(certPublicName, certPrivateName, certChainedName);
                const certs = Array.isArray(res) ? res[0] : res;
                if (certs) {
                    key = key || await resolveCertValue(certs.key || certs.certPrivate);
                    cert = cert || await resolveCertValue(certs.cert || certs.certPublic);
                    ca = ca || await resolveCertValue(certs.ca || certs.certChained);
                }
            } catch (err) {
                this.log.debug(`getCertificatesAsync fehlgeschlagen: ${err.message}`);
            }
        }

        // 3. Fallback: direktes Lesen aus system.certificates
        if (!key || !cert) {
            const sysCertObj = await this.getForeignObjectAsync('system.certificates');
            const stored = sysCertObj?.native?.certificates || {};
            key = key || await resolveCertValue(stored[certPrivateName]);
            cert = cert || await resolveCertValue(stored[certPublicName]);
            ca = ca || await resolveCertValue(stored[certChainedName]);
        }

        if (!key || !cert) {
            throw new Error(
                'HTTPS-Zertifikate konnten nicht geladen werden. Bitte wähle gültige Zertifikate unter ' +
                '"Systemeinstellungen → Zertifikate" (und im Tab "Konfiguration") oder deaktiviere HTTPS, ' +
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
     * Liefert den Pfad zur temporären PKCE/State-Datei im Instanz-Datenverzeichnis
     * (vermeidet system.adapter.*-Mutationen und dadurch verursachte Restart-Loops)
     */
    getPendingOAuthFilePath() {
        return path.join(utils.getAbsoluteInstanceDataDir(this), 'pending-oauth.json');
    }

    /**
     * Speichert PKCE codeVerifier & CSRF state asynchron in Datei (chmod 600, kein Adapter-Restart!)
     */
    async persistPendingOAuth() {
        const filePath = this.getPendingOAuthFilePath();
        const dir = path.dirname(filePath);
        await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
        const payload = JSON.stringify({
            codeVerifier: this.codeVerifier || '',
            oauthState: this.oauthState || '',
            authUrl: this.currentAuthUrl || '',
            createdAt: Date.now()
        });
        await fs.promises.writeFile(filePath, payload, { encoding: 'utf8', mode: 0o600 });
    }

    /**
     * Lädt temporären PKCE codeVerifier & CSRF state (inkl. TTL-Prüfung)
     */
    async loadPendingOAuth() {
        const filePath = this.getPendingOAuthFilePath();
        try {
            const raw = await fs.promises.readFile(filePath, 'utf8');
            const data = JSON.parse(raw);
            if (!data || typeof data.createdAt !== 'number' || Date.now() - data.createdAt > CONFIG.PENDING_OAUTH_TTL_MS) {
                await this.clearPendingOAuthFile();
                return null;
            }
            return {
                codeVerifier: data.codeVerifier || null,
                oauthState: data.oauthState || null,
                authUrl: data.authUrl || null
            };
        } catch {
            return null;
        }
    }

    /**
     * Entfernt die temporäre PKCE/State-Datei
     */
    async clearPendingOAuthFile() {
        await fs.promises.unlink(this.getPendingOAuthFilePath()).catch(() => {});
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
     * Startet den OAuth-Callback-Server, generiert & persistiert die Login-URL
     * und startet das Warten auf den Callback im Hintergrund.
     * @returns {Promise<string>} Die erzeugte Volvo-OAuth2-Login-URL
     */
    async beginOAuthFlow() {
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

        const server = new OAuthServer(oauthPort, callbackPath, bindAddress, tlsOptions, this.log, this);
        this.oauthServer = server;
        await server.start();

        const authUrl = this.getAuthorizationUrl();
        this.currentAuthUrl = authUrl;
        await this.persistPendingOAuth();

        this.log.info('═══════════════════════════════════════════════════════');
        this.log.info('WICHTIG: Öffne diese URL in deinem Browser (auch direkt im Admin UI kopierbar):');
        this.log.info(authUrl);
        this.log.info('💡 TIPP: Beim Volvo ID Login "Remember me" anhaken!');
        this.log.info('   Ohne "Remember me": 60 Min Idle / 12 Std Max');
        this.log.info('   Mit  "Remember me": 90 Tage Idle / 180 Tage Max');
        this.log.info('💡 FALLBACK: Falls der Browser-Callback fehlschlägt, die komplette');
        this.log.info('   Redirect-URL (https://...?state=...&code=...) im Admin unter');
        this.log.info('   "Manuelle Callback-URL (Fallback)" einfügen und Speichern.');
        this.log.info('═══════════════════════════════════════════════════════');

        void this.awaitOAuthCallback(server, this.oauthState);
        return authUrl;
    }

    /**
     * Wartet im Hintergrund auf den Authorization Code und tauscht ihn gegen Tokens
     * @param {OAuthServer} server
     * @param {string} expectedState
     */
    async awaitOAuthCallback(server, expectedState) {
        try {
            this.log.info('Warte auf Authorization Code...');
            const code = await server.waitForCode(CONFIG.OAUTH_TIMEOUT_MS, expectedState);

            if (this.oauthServer !== server) {
                return;
            }

            this.log.info('Authorization Code empfangen! Tausche gegen Tokens...');
            await this.exchangeAuthorizationCode(code);
            this.log.info('✅ OAuth-Flow erfolgreich abgeschlossen!');
        } catch (error) {
            if (this.oauthServer === server) {
                this.log.error(`OAuth-Flow fehlgeschlagen: ${error.message}`);
                server.stop();
                this.oauthServer = null;
                this.currentAuthUrl = null;
            }
        }
    }

    /**
     * Startet den OAuth-Flow mit lokalem Callback-Server
     */
    async startOAuthFlow() {
        try {
            await this.beginOAuthFlow();
        } catch (error) {
            this.log.error(`OAuth-Flow fehlgeschlagen: ${error.message}`);
            if (this.oauthServer) {
                this.oauthServer.stop();
                this.oauthServer = null;
            }
            this.currentAuthUrl = null;
        }
    }

    /**
     * Verarbeitet Admin-UI Nachrichten (sendTo / defaultSendTo)
     * @param {ioBroker.Message} obj
     */
    async onMessage(obj) {
        if (!obj || !obj.command || !obj.callback) {
            return;
        }

        try {
            if (obj.command === 'startOAuth') {
                if (!this.config.clientId || !this.config.clientSecret || !this.config.vccApiKey) {
                    this.sendTo(obj.from, obj.command, {
                        error: 'Bitte zuerst Client ID, Client Secret und VCC API Key speichern!'
                    }, obj.callback);
                    return;
                }

                const authUrl = await this.beginOAuthFlow();
                this.sendTo(obj.from, obj.command, {
                    openUrl: authUrl,
                    window: '_blank',
                    native: { oauthUrl: authUrl }
                }, obj.callback);
            } else if (obj.command === 'getOAuthUrl') {
                if (this.currentAuthUrl) {
                    this.sendTo(obj.from, obj.command, this.currentAuthUrl, obj.callback);
                    return;
                }
                const pending = await this.loadPendingOAuth();
                // null zurückgeben, wenn kein Flow aktiv ist, damit der Speichern-Button nicht aktiviert wird
                this.sendTo(obj.from, obj.command, pending?.authUrl || null, obj.callback);
            }
        } catch (error) {
            this.log.error(`onMessage [${obj.command}] Fehler: ${error.message}`);
            this.sendTo(obj.from, obj.command, { error: error.message }, obj.callback);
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
                timeout: CONFIG.HTTP_TIMEOUT_MS,
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Authorization': 'Basic ' + Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')
                }
            });

            this.accessToken = response.data.access_token;
            this.refreshToken = response.data.refresh_token;
            this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);

            this.log.info('Tokens erfolgreich erhalten!');
            this.log.debug(`Access Token erhalten: ${this.accessToken ? 'JA' : 'NEIN'}`);
            this.log.debug(`Refresh Token erhalten: ${this.refreshToken ? 'JA' : 'NEIN'}`);
            this.log.debug(`Token Expiry: ${this.tokenExpiry.toISOString()}`);

            // Temporäre PKCE/State-Datei löschen und Tokens + OAuth-Flags atomar speichern
            await this.clearPendingOAuthFile();
            await this.saveTokensToConfig({ resetOAuthFlags: true });

            // PKCE & State Daten löschen nach erfolgreicher Verwendung
            this.codeVerifier = null;
            this.codeChallenge = null;
            this.oauthState = null;
            this.currentAuthUrl = null;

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
     * Speichert Tokens persistent in der Konfiguration (optional inkl. OAuth-Flag-Reset in einem Aufruf)
     * @param {{ resetOAuthFlags?: boolean }} [options]
     */
    async saveTokensToConfig(options = {}) {
        try {
            this.log.info('Speichere Tokens in Konfiguration...');

            const nativeUpdate = {
                accessToken: this.accessToken ? this.encrypt(this.accessToken) : '',
                refreshToken: this.refreshToken ? this.encrypt(this.refreshToken) : '',
                tokenExpiry: this.tokenExpiry ? this.tokenExpiry.toISOString() : ''
            };

            if (options.resetOAuthFlags) {
                nativeUpdate.startOAuth = false;
                nativeUpdate.manualCallbackUrl = '';
            }

            await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                native: nativeUpdate
            });

            this.log.info('Tokens erfolgreich gespeichert');
            this.log.debug(`Refresh Token gespeichert: ${this.refreshToken ? 'JA' : 'NEIN'}`);
        } catch (error) {
            this.log.error(`Fehler beim Speichern der Tokens: ${error.message}`);
        }
    }


    /**
     * Erneuert Access Token mit Refresh Token (Single-Flight-Lock gegen Keycloak-Rotations-Race-Conditions)
     */
    async refreshAccessToken() {
        if (this.refreshPromise) {
            this.log.debug('Token-Refresh läuft bereits - warte auf Ergebnis...');
            return this.refreshPromise;
        }

        this.refreshPromise = (async () => {
            try {
                this.log.debug('Erneuere Access Token...');
                this.log.debug(`Refresh Token vorhanden: ${this.refreshToken ? 'JA' : 'NEIN'}`);

                if (!this.refreshToken) {
                    this.log.error('Kein Refresh Token vorhanden!');
                    return false;
                }

                const params = new URLSearchParams({
                    grant_type: 'refresh_token',
                    refresh_token: this.refreshToken
                });

                const response = await axios.post(TOKEN_URL, params.toString(), {
                    timeout: CONFIG.HTTP_TIMEOUT_MS,
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'Authorization': 'Basic ' + Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')
                    }
                });

                this.accessToken = response.data.access_token;
                this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);

                if (response.data.refresh_token) {
                    this.refreshToken = response.data.refresh_token;
                    this.log.debug('Neuer Refresh Token erhalten (Rotation)');
                }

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

                    this.accessToken = null;
                    this.refreshToken = null;
                    this.tokenExpiry = null;
                }

                await this.setStateAsync('info.connection', false, true).catch(() => {});
                return false;
            } finally {
                this.refreshPromise = null;
            }
        })();

        return this.refreshPromise;
    }


    /**
     * API Request mit automatischem Token-Refresh, HTTP-Timeout & 429-Backoff
     */
    async apiRequest(method, endpoint, data = null, options = {}) {
        if (this.isUnloading) {
            throw new Error('Adapter wird beendet');
        }
        if (Date.now() < this.rateLimitedUntil) {
            this.log.debug(`Rate-Limit-Backoff aktiv - Request [${endpoint}] übersprungen`);
            throw new Error('Rate limit backoff active');
        }

        // Token erneuern wenn nötig
        if (!this.tokenExpiry || this.tokenExpiry < new Date(Date.now() + CONFIG.TOKEN_REFRESH_BUFFER_MS)) {
            await this.refreshAccessToken();
        }

        if (!this.accessToken) {
            throw new Error('Kein gültiger Access Token vorhanden - bitte neu authentifizieren');
        }

        try {
            this.incrementApiCounter();

            let fullUrl;
            if (endpoint.startsWith('v1/vehicles/') && endpoint.includes('/location')) {
                fullUrl = `${LOCATION_BASE_URL}/${endpoint}`;
            } else if (endpoint.startsWith('energy/v2/')) {
                fullUrl = `${ENERGY_BASE_URL}/${endpoint.slice('energy/v2/'.length)}`;
            } else {
                fullUrl = `${API_BASE_URL}/${endpoint}`;
            }

            const config = {
                method: method,
                url: fullUrl,
                timeout: CONFIG.HTTP_TIMEOUT_MS,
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
            if (error.response?.status === 401) {
                if (this.isUnloading) {
                    throw error;
                }
                if (!options._retried && this.refreshToken) {
                    this.log.warn(`HTTP 401 (Unauthorized) bei [${endpoint}] - versuche Access Token zu erneuern...`);
                    const refreshed = await this.refreshAccessToken();
                    if (refreshed && this.accessToken) {
                        return this.apiRequest(method, endpoint, data, { ...options, _retried: true });
                    }
                }
                // Verhindert 401-Spam für alle weiteren Endpoints im laufenden Zyklus
                this.accessToken = null;
                if (!this.isUnloading) {
                    await this.setStateAsync('info.connection', false, true).catch(() => {});
                }
            }

            if (error.response?.status === 429) {
                const retryAfterSec = Number(error.response.headers?.['retry-after']);
                const backoffMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
                    ? Math.max(retryAfterSec * 1000, CONFIG.RATE_LIMIT_BACKOFF_MS)
                    : CONFIG.RATE_LIMIT_BACKOFF_MS;
                this.rateLimitedUntil = Date.now() + backoffMs;
                this.log.warn(`HTTP 429 (Rate Limit) - pausiere API-Requests für ${Math.round(backoffMs / 1000)}s`);
            }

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
        const today = new Date().toDateString();
        if (this.lastResetDate !== today) {
            this.apiRequestCount = 0;
            this.lastResetDate = today;
        }

        if (this.isUnloading) {
            return;
        }
        this.apiRequestCount++;
        // Direktes setStateAsync vermeidet unnötiges Redis-GET beim Herunterfahren
        this.setStateAsync('info.api_requests', this.apiRequestCount, true).catch(() => {});

        if (this.apiRequestCount >= CONFIG.API_RATE_LIMIT_WARN && this.apiRequestCount % 100 === 0) {
            this.log.warn(`API Request Limit wird erreicht: ${this.apiRequestCount}/${CONFIG.API_RATE_LIMIT_DAILY}`);
        }
    }

    /**
     * Plant täglichen Counter-Reset (verwalteter Timer für onUnload)
     */
    scheduleCounterReset() {
        if (this.counterResetTimeout) {
            this.clearTimeout(this.counterResetTimeout);
            this.counterResetTimeout = null;
        }

        const now = new Date();
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
        const timeUntilMidnight = tomorrow - now;

        this.counterResetTimeout = this.setTimeout(() => {
            this.counterResetTimeout = null;
            if (this.isUnloading) {
                return;
            }
            this.apiRequestCount = 0;
            this.setStateAsync('info.api_requests', 0, true).catch(() => {});
            this.log.info('API Request Counter wurde zurückgesetzt');
            this.scheduleCounterReset();
        }, timeUntilMidnight);
    }

    /**
     * Ermittelt verfügbare Fahrzeuge (Connected Vehicle API v2 liefert Objekte [{ vin: '...' }])
     */
    async discoverVehicles() {
        try {
            const data = await this.apiRequest('GET', 'vehicles');
            const list = Array.isArray(data?.data) ? data.data : [];
            const vins = list
                .map((item) => this.normalizeVin(typeof item === 'string' ? item : item?.vin))
                .filter(Boolean);

            if (vins.length > 0) {
                this.vin = vins[0];
                this.log.info(`Fahrzeug automatisch erkannt: ${this.vin}`);
                if (vins.length > 1) {
                    this.log.info(`${vins.length} Fahrzeuge gefunden. Falls ein anderes gewünscht ist, VIN im Tab "Konfiguration" eintragen.`);
                }

                await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
                    native: { vin: this.vin }
                });
            } else {
                this.log.warn('Keine gültige VIN in der Antwort von /vehicles gefunden.');
            }
        } catch (error) {
            this.log.error(`Fehler beim Ermitteln der Fahrzeuge: ${error.message}`);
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

        // Tyres (Reifen)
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
            'lock': { type: 'boolean', role: 'button', name: 'Verriegeln', read: false, write: true },
            'climatizationStart': { type: 'boolean', role: 'button', name: 'Klimatisierung Start', read: false, write: true },
            'climatizationStop': { type: 'boolean', role: 'button', name: 'Klimatisierung Stop', read: false, write: true },
            'flash': { type: 'boolean', role: 'button', name: 'Blinken', read: false, write: true },
            'honk': { type: 'boolean', role: 'button', name: 'Hupen', read: false, write: true },
            'honkAndFlash': { type: 'boolean', role: 'button', name: 'Hupen & Blinken', read: false, write: true },
            'engineStart': { type: 'boolean', role: 'button', name: 'Motor starten', read: false, write: true },
            'engineStop': { type: 'boolean', role: 'button', name: 'Motor stoppen', read: false, write: true }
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
                    read: config.read !== undefined ? config.read : true,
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
        if (!this.vin || this.isUnloading) return;
        if (!this.accessToken && !this.refreshToken) {
            this.log.debug('Fahrzeug-Update übersprungen: Keine gültigen Tokens vorhanden');
            return;
        }
        if (this.isUpdating) {
            this.log.debug('Vorheriges Fahrzeug-Update läuft noch - übersprungen');
            return;
        }

        this.isUpdating = true;
        try {
            const tasks = [
                () => this.updateLocation(),
                () => this.updateOdometer(),
                () => this.updateFuel(),
                () => this.updateStatistics(),
                () => this.updateBattery(),
                () => this.updateDoors(),
                () => this.updateWindows(),
                () => this.updateLockStatus(),
                () => this.updateEngineStatus(),
                () => this.updateDiagnostics(),
                () => this.updateTyres()
            ];
            for (const task of tasks) {
                if (this.isUnloading) {
                    break;
                }
                await task();
                if (this.isUnloading) {
                    break;
                }
                if (!this.accessToken) {
                    this.log.warn('Fahrzeug-Update abgebrochen: Authentifizierung ungültig (bitte Credentials prüfen / OAuth neu starten).');
                    break;
                }
            }
        } catch (error) {
            this.log.error(`Fehler beim Aktualisieren der Fahrzeugdaten: ${error.message}`);
        } finally {
            this.isUpdating = false;
        }
    }

    /**
     * Ruft statische Fahrzeuginformationen einmalig beim Adapterstart ab (info.model, info.modelYear, info.vin)
     */
    async updateVehicleInfo() {
        if (!this.vin) return;
        if (!this.config.scope_conve_vehicle_relation) {
            this.log.debug('Fahrzeug-Info übersprungen: Scope "conve:vehicle_relation" nicht aktiviert');
            return;
        }

        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}`, null, { silent404: true });
            const details = data?.data;
            if (!details || typeof details !== 'object') {
                return;
            }

            const model = details.descriptions?.model || details.model;
            if (model !== undefined && model !== null && model !== '') {
                await this.setStateChangedAsync(`${this.vin}.info.model`, String(model), true);
            }

            const modelYear = Number(details.modelYear);
            if (Number.isFinite(modelYear)) {
                await this.setStateChangedAsync(`${this.vin}.info.modelYear`, modelYear, true);
            }

            const vinValue = details.vin || this.vin;
            if (vinValue) {
                await this.setStateChangedAsync(`${this.vin}.info.vin`, String(vinValue), true);
            }

            this.log.debug('Fahrzeuginformationen (info.*) beim Start aktualisiert');
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen der Fahrzeuginformationen: ${error.message}`);
        }
    }

    /**
     * Ruft Tank-Restreichweite über den Statistics-Endpoint ab (fuel.distanceToEmpty)
     */
    async updateStatistics() {
        if (!this.config.scope_conve_trip_statistics) {
            this.log.debug('Statistics-Updates übersprungen: Scope "conve:trip_statistics" nicht aktiviert');
            return;
        }

        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/statistics`, null, { silent404: true });
            const distRaw = data?.data?.distanceToEmptyTank?.value ?? data?.data?.distanceToEmpty?.value;
            if (distRaw !== undefined && Number.isFinite(Number(distRaw))) {
                await this.setStateChangedAsync(`${this.vin}.fuel.distanceToEmpty`, Number(distRaw), true);
            }
            this.log.debug('Statistics-Daten aktualisiert');
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen der Statistiken: ${error.message}`);
        }
    }

    /**
     * Ruft Diagnose-Werte ab (engine.hoursToService)
     */
    async updateDiagnostics() {
        if (!this.config.scope_conve_diagnostics_workshop) {
            this.log.debug('Diagnostics-Updates übersprungen: Scope "conve:diagnostics_workshop" nicht aktiviert');
            return;
        }

        try {
            const data = await this.apiRequest('GET', `vehicles/${this.vin}/diagnostics`, null, { silent404: true });
            const hoursRaw = data?.data?.engineHoursToService?.value;
            if (hoursRaw !== undefined && Number.isFinite(Number(hoursRaw))) {
                await this.setStateChangedAsync(`${this.vin}.engine.hoursToService`, Number(hoursRaw), true);
            }
            this.log.debug('Diagnostics-Daten aktualisiert');
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen der Diagnosedaten: ${error.message}`);
        }
    }


    async updateLocation() {
        if (!this.config.scope_location_read) {
            this.log.debug('Location-Updates übersprungen: Scope nicht aktiviert');
            return;
        }

        try {
            const data = await this.apiRequest('GET', `v1/vehicles/${this.vin}/location`, null, { silent404: true });
            if (data && data.data) {
                if (data.data.geometry && data.data.geometry.coordinates) {
                    const coords = data.data.geometry.coordinates;
                    this.log.debug('Location erfolgreich aktualisiert');
                    await this.setStateChangedAsync(`${this.vin}.location.longitude`, coords[0], true);
                    await this.setStateChangedAsync(`${this.vin}.location.latitude`, coords[1], true);
                }

                if (data.data.properties) {
                    if (data.data.properties.heading !== undefined) {
                        const heading = parseFloat(data.data.properties.heading);
                        if (!isNaN(heading)) {
                            await this.setStateChangedAsync(`${this.vin}.location.heading`, heading, true);
                        }
                    }
                    if (data.data.properties.timestamp) {
                        await this.setStateChangedAsync(`${this.vin}.location.timestamp`,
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
                const odometer = data.data.odometer;

                if (odometer.value !== undefined) {
                    await this.setStateChangedAsync(`${this.vin}.odometer.value`, odometer.value, true);
                }

                if (odometer.timestamp) {
                    await this.setStateChangedAsync(`${this.vin}.odometer.timestamp`, odometer.timestamp, true);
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
                for (const wheel of ['frontLeft', 'frontRight', 'rearLeft', 'rearRight']) {
                    const entry = data.data[wheel];
                    if (entry?.value !== undefined) {
                        await this.setStateChangedAsync(`${this.vin}.tyres.${wheel}`, entry.value, true);
                    }
                    if (entry?.timestamp) {
                        await this.setStateChangedAsync(`${this.vin}.tyres.${wheel}Timestamp`, entry.timestamp, true);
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
                if (data.data.fuelAmount?.value !== undefined) {
                    await this.setStateChangedAsync(`${this.vin}.fuel.amount`, data.data.fuelAmount.value, true);
                } else if (data.data.fuelAmount !== undefined) {
                    await this.setStateChangedAsync(`${this.vin}.fuel.amount`, data.data.fuelAmount, true);
                }

                if (data.data.fuelAmountLevel?.value !== undefined) {
                    await this.setStateChangedAsync(`${this.vin}.fuel.amountLevel`, data.data.fuelAmountLevel.value, true);
                } else if (data.data.fuelAmountLevel !== undefined) {
                    await this.setStateChangedAsync(`${this.vin}.fuel.amountLevel`, data.data.fuelAmountLevel, true);
                }

                if (data.data.batteryChargeLevel?.value !== undefined) {
                    this.log.debug('Fuel-Endpoint liefert Battery-Daten - speichere in Battery-States');
                    await this.setStateChangedAsync(`${this.vin}.battery.chargeLevel`, data.data.batteryChargeLevel.value, true);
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
                await this.setStateChangedAsync(`${this.vin}.battery.chargeLevel`, chargeLevel, true);
            }

            const electricRange = getOkValue(state.electricRange);
            if (electricRange !== undefined) {
                const unit = state.electricRange?.unit;
                const rangeKm = unit === 'm' ? electricRange / 1000 : electricRange;
                await this.setStateChangedAsync(`${this.vin}.battery.distanceToEmpty`, rangeKm, true);
            }

            const timeToTarget = getOkValue(state.estimatedChargingTimeToTargetBatteryChargeLevel);
            if (timeToTarget !== undefined) {
                await this.setStateChangedAsync(`${this.vin}.battery.timeToFullyCharged`, timeToTarget, true);
            }

            const chargingStatus = getOkValue(state.chargingStatus);
            if (chargingStatus !== undefined) {
                await this.setStateChangedAsync(`${this.vin}.battery.chargingStatus`, chargingStatus, true);
                await this.setStateChangedAsync(`${this.vin}.battery.isCharging`, chargingStatus === 'CHARGING', true);
            }

            const chargerConnectionStatus = getOkValue(state.chargerConnectionStatus);
            if (chargerConnectionStatus !== undefined) {
                await this.setStateChangedAsync(`${this.vin}.battery.chargerConnectionStatus`, chargerConnectionStatus, true);
            }

            const targetChargeLevel = getOkValue(state.targetBatteryChargeLevel);
            if (targetChargeLevel !== undefined) {
                await this.setStateChangedAsync(`${this.vin}.battery.targetChargeLevel`, targetChargeLevel, true);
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
                const getValue = (obj) => obj?.value || obj;

                await this.setStateChangedAsync(`${this.vin}.doors.frontLeft`, getValue(data.data.frontLeftDoor) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.doors.frontRight`, getValue(data.data.frontRightDoor) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.doors.rearLeft`, getValue(data.data.rearLeftDoor) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.doors.rearRight`, getValue(data.data.rearRightDoor) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.doors.hood`, getValue(data.data.hood) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.doors.tailgate`, getValue(data.data.tailgate) === 'OPEN', true);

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
                const getValue = (obj) => obj?.value || obj;

                await this.setStateChangedAsync(`${this.vin}.windows.frontLeft`, getValue(data.data.frontLeftWindow) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.windows.frontRight`, getValue(data.data.frontRightWindow) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.windows.rearLeft`, getValue(data.data.rearLeftWindow) === 'OPEN', true);
                await this.setStateChangedAsync(`${this.vin}.windows.rearRight`, getValue(data.data.rearRightWindow) === 'OPEN', true);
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
                const lockStatus = data.data.centralLock.value || data.data.centralLock;
                await this.setStateChangedAsync(`${this.vin}.lock.status`, lockStatus, true);
                this.log.debug(`Lock-Status aktualisiert: ${lockStatus}`);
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
                const engineStatus = data.data.engineStatus.value || data.data.engineStatus;
                await this.setStateChangedAsync(`${this.vin}.engine.status`, engineStatus, true);
            }
        } catch (error) {
            this.log.debug(`Fehler beim Abrufen des Motorstatus: ${error.message}`);
        }
    }

    /**
     * State-Änderungen behandeln (SEC-02: val===true + Cooldown, AP-07: finally-Reset)
     */
    async onStateChange(id, state) {
        if (!state || state.ack) return;
        if (!id.includes('.commands.')) return;

        // SEC-02: Nur explizites true darf Fahrzeugbefehle auslösen
        if (state.val !== true) {
            this.log.debug(`Ignoriere Command-State ${id} mit Wert ${JSON.stringify(state.val)}`);
            return;
        }

        const command = id.split('.').pop();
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
        const commandEndpoints = {
            'lock': 'commands/lock',
            'climatizationStart': 'commands/climatization-start',
            'climatizationStop': 'commands/climatization-stop',
            'flash': 'commands/flash',
            'honk': 'commands/honk',
            'honkAndFlash': 'commands/honk-and-flash',
            'engineStart': 'commands/engine-start',
            'engineStop': 'commands/engine-stop'
        };

        try {
            if (!commandEndpoints[command]) {
                this.log.warn(`Unbekannter Befehl: ${command}`);
                return;
            }

            if (requiredScopes[command] && !this.config[requiredScopes[command]]) {
                this.log.error(`Befehl ${command} nicht erlaubt! Aktiviere '${requiredScopes[command]}' in der Konfiguration.`);
                return;
            }

            const now = Date.now();
            const lastTs = this.lastCommandTimestamps.get(command) || 0;
            if (now - lastTs < CONFIG.COMMAND_COOLDOWN_MS) {
                this.log.warn(`Befehl ${command} ignoriert (Cooldown ${CONFIG.COMMAND_COOLDOWN_MS}ms aktiv).`);
                return;
            }
            this.lastCommandTimestamps.set(command, now);

            const endpoint = commandEndpoints[command];
            this.log.info(`Sende Befehl an Volvo API: ${endpoint}`);
            await this.apiRequest('POST', `vehicles/${this.vin}/${endpoint}`);
            this.log.info(`✅ Befehl ${command} erfolgreich ausgeführt`);

            if (command === 'lock') {
                this.log.info(`Plane Lock-Status Updates: ${CONFIG.LOCK_FOLLOWUP_DELAYS_MS.map((ms) => `${ms / 1000}s`).join(', ')}`);
                CONFIG.LOCK_FOLLOWUP_DELAYS_MS.forEach((delayMs, idx) => {
                    this.scheduleTimeout(async () => {
                        this.log.debug(`Lock-Status Update ${idx + 1}/${CONFIG.LOCK_FOLLOWUP_DELAYS_MS.length} (nach ${delayMs / 1000}s)...`);
                        await this.updateLockStatus();
                        await this.updateDoors();
                    }, delayMs);
                });
            } else {
                this.log.debug(`Aktualisiere Fahrzeugdaten nach Befehl in ${CONFIG.COMMAND_FOLLOWUP_DELAY_MS / 1000}s...`);
                this.scheduleTimeout(async () => {
                    await this.updateVehicleData();
                }, CONFIG.COMMAND_FOLLOWUP_DELAY_MS);
            }
        } catch (error) {
            this.log.error(`Fehler beim Ausführen von ${command}: ${error.message}`);
            if (error.response) {
                this.log.error(`Status: ${error.response.status}`);
                this.log.error(`Data: ${JSON.stringify(error.response.data)}`);
            }
        } finally {
            // AP-07: Pushbutton zuverlässig zurücksetzen
            await this.setStateAsync(id, false, true).catch(() => {});
        }
    }

    /**
     * Adapter wird beendet (PP-09: alle Timer sauber aufräumen)
     */
    async onUnload(callback) {
        this.isUnloading = true;
        try {
            if (this.updateInterval) {
                this.clearInterval(this.updateInterval);
                this.updateInterval = null;
            }
            if (this.counterResetTimeout) {
                this.clearTimeout(this.counterResetTimeout);
                this.counterResetTimeout = null;
            }
            for (const handle of this.pendingTimeouts) {
                this.clearTimeout(handle);
            }
            this.pendingTimeouts.clear();
            if (this.oauthServer) {
                this.oauthServer.stop();
                this.oauthServer = null;
            }
            this.currentAuthUrl = null;
            await this.setStateAsync('info.connection', false, true).catch(() => {});
        } catch {
            // Fehler beim Beenden ignorieren
        } finally {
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
