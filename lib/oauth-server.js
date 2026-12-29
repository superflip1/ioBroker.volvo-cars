/**
 * Lokaler OAuth2 Callback Server
 * Empfängt den Authorization Code von Volvo (Keycloak) mit anpassbarem Port/Pfad und State-CSRF-Prüfung
 */

'use strict';

const http = require('http');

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
    constructor(port = 3000, callbackPath = '/callback', bindAddress = '0.0.0.0') {
        this.port = port;
        this.callbackPath = callbackPath || '/callback';
        this.bindAddress = bindAddress || '0.0.0.0';
        this.isRunning = false;
        this.expectedState = null;
        this.server = null;
        this.codeResolve = null;
        this.codeReject = null;
    }

    /**
     * Prüft ob der Server bereits läuft
     */
    isServerRunning() {
        return this.isRunning;
    }

    /**
     * Startet den Server ohne auf Code zu warten
     * Gibt die Port-Nummer zurück
     */
    async start() {
        if (this.isRunning) {
            throw new Error('Server läuft bereits');
        }

        return new Promise((resolve, reject) => {
            this.server = http.createServer((req, res) => {
                const url = new URL(req.url, `http://localhost:${this.port}`);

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
                        const safeCode = escapeHtml(code);
                        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(`
                            <!DOCTYPE html>
                            <html>
                            <head>
                                <title>Volvo OAuth - Erfolgreich</title>
                                <style>
                                    body { font-family: Arial, sans-serif; padding: 50px; text-align: center; }
                                    .success { color: green; font-size: 24px; margin: 20px; }
                                    .code {
                                        background: #f0f0f0;
                                        padding: 20px;
                                        margin: 20px auto;
                                        max-width: 500px;
                                        font-family: monospace;
                                        word-break: break-all;
                                    }
                                </style>
                            </head>
                            <body>
                                <h1>✅ Authentifizierung erfolgreich!</h1>
                                <div class="success">Code empfangen</div>
                                <div class="code">${safeCode}</div>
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
            });

            this.server.listen(this.port, this.bindAddress, () => {
                this.isRunning = true;
                console.log(`OAuth Server läuft auf http://${this.bindAddress}:${this.port}${this.callbackPath}`);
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
            const timeout = setTimeout(() => {
                cleanup();
                this.stop();
                reject(new Error('OAuth timeout - kein Code innerhalb von 5 Minuten erhalten'));
            }, timeoutMs);

            const cleanup = () => {
                clearTimeout(timeout);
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
        if (this.server) {
            this.server.close();
            this.server = null;
        }
    }
}

module.exports = OAuthServer;
