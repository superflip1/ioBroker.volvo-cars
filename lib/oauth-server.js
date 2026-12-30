/**
 * Lokaler OAuth2 Callback Server
 * Empfängt den Authorization Code von Volvo (Keycloak) über HTTP oder HTTPS
 * mit anpassbarem Port/Pfad, State-CSRF-Prüfung und Parser für manuellen Callback-Fallback
 */

'use strict';

const http = require('node:http');
const https = require('node:https');

/**
 * Escaped HTML-Sonderzeichen zur sicheren Ausgabe in Antwortseiten
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

class OAuthServer {
    constructor(port = 3000, callbackPath = '/callback', bindAddress = '0.0.0.0', tlsOptions = null, logger = null, timerApi = null) {
        this.port = port;
        this.callbackPath = callbackPath || '/callback';
        this.bindAddress = bindAddress || '0.0.0.0';
        this.tlsOptions = tlsOptions && tlsOptions.key && tlsOptions.cert ? tlsOptions : null;
        this.isHttps = Boolean(this.tlsOptions);
        this.logger = logger;
        this.timerApi = timerApi || globalThis;
        this.isRunning = false;
        this.expectedState = null;
        this.server = null;
        this.waitTimeout = null;
        this.codeResolve = null;
        this.codeReject = null;
    }

    /**
     * Parst eine manuell eingefügte Callback-URL, einen Query-String oder einen rohen Authorization Code
     * @param {string} input
     * @param {string|null} [expectedState=null]
     * @returns {{ code: string, stateValidated: boolean }}
     */
    static parseCallbackInput(input, expectedState = null) {
        const trimmed = typeof input === 'string' ? input.trim() : '';
        if (!trimmed) {
            throw new Error('Callback-URL oder Authorization Code ist leer');
        }

        const isUrlOrQuery = /^https?:\/\//i.test(trimmed) || trimmed.includes('?') || trimmed.includes('code=') || trimmed.includes('error=');
        if (!isUrlOrQuery) {
            return { code: trimmed, stateValidated: false };
        }

        let url;
        try {
            if (/^https?:\/\//i.test(trimmed)) {
                url = new URL(trimmed);
            } else if (trimmed.startsWith('?')) {
                url = new URL(`https://localhost/callback${trimmed}`);
            } else {
                url = new URL(`https://localhost/callback?${trimmed}`);
            }
        } catch {
            throw new Error('Ungültige Callback-URL');
        }

        const error = url.searchParams.get('error');
        const errorDescription = url.searchParams.get('error_description') || '';
        if (error) {
            throw new Error(`OAuth Error: ${error}${errorDescription ? ` (${errorDescription})` : ''}`);
        }

        const state = url.searchParams.get('state');
        if (expectedState && state !== expectedState) {
            throw new Error('OAuth state mismatch');
        }

        const code = url.searchParams.get('code');
        if (!code) {
            throw new Error('Kein Authorization Code in der Callback-URL gefunden');
        }

        return { code, stateValidated: Boolean(expectedState) };
    }

    /**
     * Prüft ob der Server bereits läuft
     */
    isServerRunning() {
        return this.isRunning;
    }

    /**
     * Startet den Server (HTTP oder HTTPS) ohne auf Code zu warten
     * Gibt die Port-Nummer zurück
     */
    async start() {
        if (this.isRunning) {
            throw new Error('Server läuft bereits');
        }

        const protocol = this.isHttps ? 'https' : 'http';

        return new Promise((resolve, reject) => {
            const requestHandler = (req, res) => {
                const url = new URL(req.url, `${protocol}://localhost:${this.port}`);

                if (url.pathname === this.callbackPath) {
                    const code = url.searchParams.get('code');
                    const error = url.searchParams.get('error');
                    const errorDescription = url.searchParams.get('error_description') || '';
                    const state = url.searchParams.get('state');

                    if (error) {
                        const safeError = escapeHtml(error);
                        const safeDescription = escapeHtml(errorDescription);
                        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(`
                            <!DOCTYPE html>
                            <html>
                            <head>
                                <title>Volvo OAuth - Fehler</title>
                                <style>
                                    body { font-family: Arial, sans-serif; padding: 50px; text-align: center; }
                                    .error { color: red; font-size: 24px; margin: 20px; }
                                    .details { color: #666; }
                                </style>
                            </head>
                            <body>
                                <h1>❌ Authentifizierung fehlgeschlagen</h1>
                                <div class="error">${safeError}</div>
                                <div class="details">${safeDescription}</div>
                                <p>Du kannst dieses Fenster schließen.</p>
                            </body>
                            </html>
                        `);

                        if (this.codeReject) {
                            this.codeReject(new Error(`OAuth Error: ${error}${errorDescription ? ` (${errorDescription})` : ''}`));
                        }
                        return;
                    }

                    // CSRF-Schutz: state-Parameter prüfen, sofern erwartet
                    if (this.expectedState && state !== this.expectedState) {
                        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(`
                            <!DOCTYPE html>
                            <html>
                            <head>
                                <title>Volvo OAuth - Sicherheitsfehler</title>
                                <style>
                                    body { font-family: Arial, sans-serif; padding: 50px; text-align: center; }
                                    .error { color: red; font-size: 24px; margin: 20px; }
                                </style>
                            </head>
                            <body>
                                <h1>❌ Authentifizierung abgelehnt</h1>
                                <div class="error">Ungültiger State-Parameter (CSRF-Schutz)</div>
                                <p>Bitte starte den OAuth-Flow im ioBroker Admin erneut.</p>
                            </body>
                            </html>
                        `);

                        if (this.codeReject) {
                            this.codeReject(new Error('OAuth state mismatch'));
                        }
                        return;
                    }

                    if (code) {
                        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(`
                            <!DOCTYPE html>
                            <html>
                            <head>
                                <title>Volvo OAuth - Erfolgreich</title>
                                <style>
                                    body { font-family: Arial, sans-serif; padding: 50px; text-align: center; }
                                    .success { color: green; font-size: 24px; margin: 20px; }
                                </style>
                            </head>
                            <body>
                                <h1>✅ Authentifizierung erfolgreich!</h1>
                                <div class="success">Code empfangen</div>
                                <p>Der Adapter verarbeitet jetzt den Code automatisch.</p>
                                <p><strong>Du kannst dieses Fenster schließen.</strong></p>
                            </body>
                            </html>
                        `);

                        if (this.codeResolve) {
                            this.codeResolve(code);
                        }
                    } else {
                        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(`
                            <!DOCTYPE html>
                            <html>
                            <head><title>Volvo OAuth - Fehler</title></head>
                            <body>
                                <h1>Ungültige Anfrage</h1>
                                <p>Kein Authorization Code gefunden.</p>
                            </body>
                            </html>
                        `);
                    }
                } else {
                    res.writeHead(404, { 'Content-Type': 'text/plain' });
                    res.end('Not Found');
                }
            };

            if (this.isHttps) {
                const serverOptions = {
                    key: this.tlsOptions.key,
                    cert: this.tlsOptions.cert,
                    ...(this.tlsOptions.ca ? { ca: this.tlsOptions.ca } : {})
                };
                this.server = https.createServer(serverOptions, requestHandler);
            } else {
                this.server = http.createServer(requestHandler);
            }

            this.server.listen(this.port, this.bindAddress, () => {
                this.isRunning = true;
                if (this.logger && typeof this.logger.info === 'function') {
                    this.logger.info(`OAuth Server läuft auf ${protocol}://${this.bindAddress}:${this.port}${this.callbackPath}`);
                }
                resolve(this.port);
            });

            this.server.on('error', (error) => {
                this.isRunning = false;
                if (error.code === 'EADDRINUSE') {
                    reject(new Error(`Port ${this.port} ist bereits in Benutzung`));
                } else {
                    reject(error);
                }
            });
        });
    }

    /**
     * Startet den Server (falls nötig) und wartet auf den Authorization Code
     * @param {number} [timeoutMs=300000]
     * @param {string|null} [expectedState=null]
     */
    async waitForCode(timeoutMs = 300000, expectedState = null) {
        this.expectedState = expectedState;

        return new Promise((resolve, reject) => {
            if (this.waitTimeout) {
                this.timerApi.clearTimeout(this.waitTimeout);
                this.waitTimeout = null;
            }

            const timeout = this.timerApi.setTimeout(() => {
                cleanup();
                this.stop();
                reject(new Error('OAuth timeout - kein Code innerhalb von 5 Minuten erhalten'));
            }, timeoutMs);
            this.waitTimeout = timeout;

            const cleanup = () => {
                if (this.waitTimeout) {
                    this.timerApi.clearTimeout(this.waitTimeout);
                    this.waitTimeout = null;
                }
                this.codeResolve = null;
                this.codeReject = null;
                this.expectedState = null;
            };

            this.codeResolve = (code) => {
                cleanup();
                this.stop();
                resolve(code);
            };

            this.codeReject = (error) => {
                cleanup();
                this.stop();
                reject(error);
            };

            if (!this.isRunning) {
                this.start().catch((error) => {
                    cleanup();
                    reject(error);
                });
            }
        });
    }

    /**
     * Stoppt den Server
     */
    stop() {
        this.isRunning = false;
        this.expectedState = null;
        if (this.waitTimeout) {
            this.timerApi.clearTimeout(this.waitTimeout);
            this.waitTimeout = null;
        }
        this.codeResolve = null;
        this.codeReject = null;
        if (this.server) {
            this.server.close();
            this.server = null;
        }
    }
}

OAuthServer.escapeHtml = escapeHtml;

module.exports = OAuthServer;
