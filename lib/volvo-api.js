/**
 * Volvo Connected Vehicle API Client
 * Separate Bibliothek für bessere Code-Organisation
 */

'use strict';

const axios = require('axios');
const crypto = require('crypto');

class VolvoAPI {
    constructor(config, logger) {
        this.config = config;
        this.log = logger;
        
        this.AUTH_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth';
        this.TOKEN_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token';
        this.API_BASE_URL = 'https://api.volvocars.com/connected-vehicle/v2';
        this.redirectUri = (config.redirectUri || 'https://localhost:3000/callback').trim();
        this.httpTimeoutMs = 15000;

        this.accessToken = null;
        this.refreshToken = null;
        this.tokenExpiry = null;
        this.codeVerifier = null;
        this.codeChallenge = null;
        this.oauthState = null;
    }

    /**
     * Setzt die Tokens
     */
    setTokens(accessToken, refreshToken, tokenExpiry) {
        this.accessToken = accessToken;
        this.refreshToken = refreshToken;
        this.tokenExpiry = tokenExpiry ? new Date(tokenExpiry) : null;
    }

    /**
     * Generiert PKCE Code Verifier und Challenge
     */
    generatePKCE() {
        // Code Verifier: 43-128 Zeichen, base64url encoded
        this.codeVerifier = crypto.randomBytes(32).toString('base64url');
        
        // Code Challenge: SHA256 Hash des Verifiers, base64url encoded
        this.codeChallenge = crypto
            .createHash('sha256')
            .update(this.codeVerifier)
            .digest('base64url');
        
        this.log.debug('PKCE Code Verifier und Challenge generiert');
    }

    /**
     * Gibt die Authorization URL zurück
     */
    getAuthorizationUrl() {
        // PKCE & state generieren
        this.generatePKCE();
        this.oauthState = crypto.randomBytes(16).toString('hex');

        const scopes = [
            'openid', 'profile', 'email',
            'conve:brake_status', 'conve:climatization_start_stop',
            'conve:command_accessibility', 'conve:commands',
            'conve:diagnostics_engine_status', 'conve:diagnostics_workshop',
            'conve:doors_status', 'conve:engine_status', 'conve:fuel_status',
            'conve:honk_flash', 'conve:lock', 'conve:lock_status',
            'conve:navigation', 'conve:odometer_status', 'conve:trip_statistics',
            'conve:tyre_status', 'conve:unlock', 'conve:vehicle_relation',
            'conve:warnings', 'conve:windows_status',
            'energy:battery_charge_level', 'energy:charging_connection_status',
            'energy:charging_system_status', 'energy:electric_range',
            'energy:estimated_charging_time', 'energy:recharge_status'
        ];

        const params = new URLSearchParams({
            response_type: 'code',
            client_id: this.config.clientId,
            redirect_uri: this.redirectUri,
            scope: scopes.join(' '),
            state: this.oauthState,
            code_challenge: this.codeChallenge,
            code_challenge_method: 'S256'
        });

        return `${this.AUTH_URL}?${params.toString()}`;
    }

    /**
     * Tauscht Authorization Code gegen Tokens
     */
    async exchangeCode(authorizationCode) {
        try {
            const params = new URLSearchParams({
                grant_type: 'authorization_code',
                code: authorizationCode,
                redirect_uri: this.redirectUri,
                code_verifier: this.codeVerifier
            });

            const response = await axios.post(
                this.TOKEN_URL,
                params.toString(),
                {
                    timeout: this.httpTimeoutMs,
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'Authorization': 'Basic ' + Buffer.from(
                            `${this.config.clientId}:${this.config.clientSecret}`
                        ).toString('base64')
                    }
                }
            );

            this.accessToken = response.data.access_token;
            this.refreshToken = response.data.refresh_token;
            this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);

            // PKCE & State Daten löschen nach erfolgreicher Verwendung
            this.codeVerifier = null;
            this.codeChallenge = null;
            this.oauthState = null;

            return {
                accessToken: this.accessToken,
                refreshToken: this.refreshToken,
                tokenExpiry: this.tokenExpiry.toISOString()
            };
        } catch (error) {
            this.log.error(`Token exchange failed: ${error.message}`);
            if (error.response) {
                this.log.error(`Response: ${JSON.stringify(error.response.data)}`);
            }
            throw error;
        }
    }

    /**
     * Erneuert Access Token
     */
    async refreshAccessToken() {
        try {
            this.log.debug('Refreshing access token...');

            const params = new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: this.refreshToken
            });

            const response = await axios.post(
                this.TOKEN_URL,
                params.toString(),
                {
                    timeout: this.httpTimeoutMs,
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'Authorization': 'Basic ' + Buffer.from(
                            `${this.config.clientId}:${this.config.clientSecret}`
                        ).toString('base64')
                    }
                }
            );

            this.accessToken = response.data.access_token;
            this.tokenExpiry = new Date(Date.now() + response.data.expires_in * 1000);

            this.log.debug('Access token refreshed successfully');

            return {
                accessToken: this.accessToken,
                tokenExpiry: this.tokenExpiry.toISOString()
            };
        } catch (error) {
            this.log.error(`Token refresh failed: ${error.message}`);
            throw error;
        }
    }

    /**
     * Prüft ob Token erneuert werden muss
     */
    needsRefresh() {
        if (!this.tokenExpiry) return true;
        // Erneuere 1 Minute vor Ablauf
        return this.tokenExpiry < new Date(Date.now() + 60000);
    }

    /**
     * Führt API Request aus
     */
    async request(method, endpoint, data = null) {
        // Token erneuern wenn nötig
        if (this.needsRefresh()) {
            const tokens = await this.refreshAccessToken();
            // Callback für Adapter zum Speichern der Tokens
            if (this.onTokenRefresh) {
                this.onTokenRefresh(tokens);
            }
        }

        try {
            const config = {
                method: method,
                url: `${this.API_BASE_URL}/${endpoint}`,
                headers: {
                    'Authorization': `Bearer ${this.accessToken}`,
                    'vcc-api-key': this.config.vccApiKey,
                    'Content-Type': 'application/json'
                },
                timeout: this.httpTimeoutMs
            };

            if (data) {
                config.data = data;
            }

            const response = await axios(config);
            return response.data;
        } catch (error) {
            // Detaillierte Fehlerbehandlung
            if (error.response) {
                const status = error.response.status;
                const data = error.response.data;

                switch (status) {
                    case 401:
                        this.log.error('API Authentication failed - Token may be invalid');
                        throw new Error('Authentication failed');
                    case 403:
                        this.log.error('API Access forbidden - Check scopes');
                        throw new Error('Access forbidden');
                    case 404:
                        this.log.debug(`API Endpoint not found: ${endpoint}`);
                        throw new Error('Endpoint not found');
                    case 429:
                        this.log.warn('API Rate limit exceeded');
                        throw new Error('Rate limit exceeded');
                    case 500:
                    case 502:
                    case 503:
                        this.log.error(`API Server error: ${status}`);
                        throw new Error('Server error');
                    default:
                        this.log.error(`API Request failed: ${status} - ${JSON.stringify(data)}`);
                        throw new Error(`API error: ${status}`);
                }
            } else if (error.request) {
                this.log.error('API Request timeout or network error');
                throw new Error('Network error');
            } else {
                this.log.error(`API Request error: ${error.message}`);
                throw error;
            }
        }
    }

    /**
     * Vehicle-spezifische Methoden
     */

    async getVehicles() {
        return this.request('GET', 'vehicles');
    }

    async getVehicleDetails(vin) {
        return this.request('GET', `vehicles/${vin}`);
    }

    async getLocation(vin) {
        return this.request('GET', `vehicles/${vin}/location`);
    }

    async getOdometer(vin) {
        return this.request('GET', `vehicles/${vin}/odometer`);
    }

    async getFuel(vin) {
        return this.request('GET', `vehicles/${vin}/fuel`);
    }

    async getRechargeStatus(vin) {
        return this.request('GET', `vehicles/${vin}/recharge-status`);
    }

    async getBatteryChargeLevel(vin) {
        return this.request('GET', `vehicles/${vin}/battery-charge-level`);
    }

    async getDoors(vin) {
        return this.request('GET', `vehicles/${vin}/doors`);
    }

    async getWindows(vin) {
        return this.request('GET', `vehicles/${vin}/windows`);
    }

    async getTyres(vin) {
        return this.request('GET', `vehicles/${vin}/tyres`);
    }

    async getEngineStatus(vin) {
        return this.request('GET', `vehicles/${vin}/engine-status`);
    }

    async getWarnings(vin) {
        return this.request('GET', `vehicles/${vin}/warnings`);
    }

    async getBrakeFluid(vin) {
        return this.request('GET', `vehicles/${vin}/brake-fluid`);
    }

    async getWasherFluid(vin) {
        return this.request('GET', `vehicles/${vin}/washer-fluid`);
    }

    async getDiagnostics(vin) {
        return this.request('GET', `vehicles/${vin}/diagnostics`);
    }

    /**
     * Command-spezifische Methoden
     */

    async getAvailableCommands(vin) {
        return this.request('GET', `vehicles/${vin}/commands`);
    }

    async lock(vin) {
        return this.request('POST', `vehicles/${vin}/commands/lock`);
    }

    async unlock(vin) {
        return this.request('POST', `vehicles/${vin}/commands/unlock`);
    }

    async climatizationStart(vin) {
        return this.request('POST', `vehicles/${vin}/commands/climatization-start`);
    }

    async climatizationStop(vin) {
        return this.request('POST', `vehicles/${vin}/commands/climatization-stop`);
    }

    async flash(vin) {
        return this.request('POST', `vehicles/${vin}/commands/flash`);
    }

    async honk(vin) {
        return this.request('POST', `vehicles/${vin}/commands/honk`);
    }

    async honkAndFlash(vin) {
        return this.request('POST', `vehicles/${vin}/commands/honk-and-flash`);
    }

    /**
     * Hilfsmethoden für Datenkonvertierung
     */

    convertFuelConsumption(value, fromUnit, toUnit) {
        // l/100km zu anderen Einheiten
        if (fromUnit === 'l/100km') {
            if (toUnit === 'mpg_uk') {
                return 282.481 / value; // UK mpg
            } else if (toUnit === 'mpg_us') {
                return 235.215 / value; // US mpg
            }
        }
        return value;
    }

    convertEnergyConsumption(value, fromUnit, toUnit) {
        // kWh/100km zu mi/kWh
        if (fromUnit === 'kWh/100km' && toUnit === 'mi/kWh') {
            return 62.137 / value;
        } else if (fromUnit === 'mi/kWh' && toUnit === 'kWh/100km') {
            return 62.137 / value;
        }
        return value;
    }

    convertDistance(meters) {
        return meters / 1000; // meters to kilometers
    }

    convertSpeed(mps) {
        return mps * 3.6; // m/s to km/h
    }
}

module.exports = VolvoAPI;
