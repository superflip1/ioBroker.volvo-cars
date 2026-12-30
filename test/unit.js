'use strict';

const { expect } = require('chai');
const http = require('http');
const VolvoAPI = require('../lib/volvo-api');
const OAuthServer = require('../lib/oauth-server');

function httpGet(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            let body = '';
            res.on('data', (chunk) => {
                body += chunk;
            });
            res.on('end', () => {
                resolve({ statusCode: res.statusCode, body });
            });
        }).on('error', reject);
    });
}

describe('VolvoAPI Unit Tests', () => {
    let api;
    const mockConfig = {
        clientId: 'vid-dc-test-client-id',
        clientSecret: 'test-client-secret',
        vccApiKey: 'test-api-key',
        redirectUri: 'http://192.168.1.10:8088/custom/callback'
    };
    const mockLogger = {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {}
    };

    beforeEach(() => {
        api = new VolvoAPI(mockConfig, mockLogger);
    });

    describe('Constructor', () => {
        it('should initialize with Keycloak OAuth2 URLs and custom redirectUri', () => {
            expect(api.AUTH_URL).to.equal('https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth');
            expect(api.TOKEN_URL).to.equal('https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token');
            expect(api.API_BASE_URL).to.equal('https://api.volvocars.com/connected-vehicle/v2');
            expect(api.redirectUri).to.equal(mockConfig.redirectUri);
        });

        it('should fall back to default localhost https redirectUri when omitted', () => {
            const defaultApi = new VolvoAPI({ clientId: 'cid' }, mockLogger);
            expect(defaultApi.redirectUri).to.equal('https://localhost:3000/callback');
        });
    });

    describe('getAuthorizationUrl()', () => {
        it('should generate Keycloak authorization URL with PKCE, state, and custom redirect_uri', () => {
            const url = new URL(api.getAuthorizationUrl());

            expect(`${url.origin}${url.pathname}`).to.equal(
                'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth'
            );
            expect(url.searchParams.get('client_id')).to.equal('vid-dc-test-client-id');
            expect(url.searchParams.get('response_type')).to.equal('code');
            expect(url.searchParams.get('redirect_uri')).to.equal(mockConfig.redirectUri);
            expect(url.searchParams.get('code_challenge_method')).to.equal('S256');
            expect(url.searchParams.get('code_challenge')).to.be.a('string').and.not.be.empty;
            expect(url.searchParams.get('state')).to.equal(api.oauthState);
            expect(url.searchParams.get('scope')).to.include('openid');
        });
    });

    describe('setTokens() & needsRefresh()', () => {
        it('should handle token expiry properly', () => {
            expect(api.needsRefresh()).to.be.true;

            api.setTokens('access', 'refresh', new Date(Date.now() - 1000).toISOString());
            expect(api.needsRefresh()).to.be.true;

            api.setTokens('access', 'refresh', new Date(Date.now() + 30000).toISOString());
            expect(api.needsRefresh()).to.be.true;

            api.setTokens('access', 'refresh', new Date(Date.now() + 300000).toISOString());
            expect(api.needsRefresh()).to.be.false;
        });
    });

    describe('Conversion Methods', () => {
        it('should convert fuel consumption units', () => {
            expect(api.convertFuelConsumption(5, 'l/100km', 'mpg_uk')).to.be.closeTo(56.496, 0.1);
            expect(api.convertFuelConsumption(5, 'l/100km', 'mpg_us')).to.be.closeTo(47.043, 0.1);
            expect(api.convertFuelConsumption(5, 'l/100km', 'l/100km')).to.equal(5);
        });

        it('should convert energy consumption, distance, and speed', () => {
            expect(api.convertEnergyConsumption(20, 'kWh/100km', 'mi/kWh')).to.be.closeTo(3.107, 0.1);
            expect(api.convertEnergyConsumption(3, 'mi/kWh', 'kWh/100km')).to.be.closeTo(20.712, 0.1);
            expect(api.convertDistance(5000)).to.equal(5);
            expect(api.convertSpeed(10)).to.equal(36);
        });
    });
});

describe('OAuthServer Unit Tests', () => {
    it('should accept valid code and matching state on a custom callback path without echoing code in HTML', async () => {
        const server = new OAuthServer(0, '/custom/cb', '127.0.0.1');
        await server.start();
        const port = server.server.address().port;
        server.port = port;

        const codePromise = server.waitForCode(5000, 'expected-state-123');
        const payload = 'secret-auth-code-xyz';
        const res = await httpGet(
            `http://127.0.0.1:${port}/custom/cb?code=${encodeURIComponent(payload)}&state=expected-state-123`
        );

        expect(res.statusCode).to.equal(200);
        expect(res.body).to.include('Code empfangen');
        expect(res.body).to.not.include(payload);

        const receivedCode = await codePromise;
        expect(receivedCode).to.equal(payload);
        expect(server.isServerRunning()).to.equal(false);
    });

    it('should escape HTML in error responses', async () => {
        const server = new OAuthServer(0, '/err', '127.0.0.1');
        await server.start();
        const port = server.server.address().port;
        server.port = port;

        const codePromise = server.waitForCode(5000, 'state-1').then(
            () => null,
            (err) => err
        );
        const xss = '<script>alert(1)</script>';
        const res = await httpGet(
            `http://127.0.0.1:${port}/err?error=access_denied&error_description=${encodeURIComponent(xss)}`
        );

        expect(res.statusCode).to.equal(200);
        expect(res.body).to.include('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(res.body).to.not.include(xss);

        const caughtError = await codePromise;
        expect(caughtError).to.be.an('error');
        expect(caughtError.message).to.include('OAuth Error: access_denied');
        expect(server.isServerRunning()).to.equal(false);
    });

    it('should expose escapeHtml helper', () => {
        expect(OAuthServer.escapeHtml('<a href="x">\'&</a>')).to.equal('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&lt;/a&gt;');
    });

    it('should reject requests with mismatched state parameter', async () => {
        const server = new OAuthServer(0, '/cb', '127.0.0.1');
        await server.start();
        const port = server.server.address().port;
        server.port = port;

        const codePromise = server.waitForCode(5000, 'good-state').then(
            () => null,
            (err) => err
        );
        const res = await httpGet(`http://127.0.0.1:${port}/cb?code=12345&state=bad-state`);

        expect(res.statusCode).to.equal(400);
        expect(res.body).to.include('CSRF-Schutz');

        const caughtError = await codePromise;
        expect(caughtError).to.be.an('error');
        expect(caughtError.message).to.equal('OAuth state mismatch');
        expect(server.isServerRunning()).to.equal(false);
    });

    it('should reset isRunning flag on stop()', async () => {
        const server = new OAuthServer(0, '/callback', '127.0.0.1');
        await server.start();
        expect(server.isServerRunning()).to.equal(true);
        server.stop();
        expect(server.isServerRunning()).to.equal(false);
    });

    it('should detect HTTPS mode when TLS options are provided', () => {
        const httpServer = new OAuthServer(0, '/callback', '127.0.0.1');
        expect(httpServer.isHttps).to.equal(false);

        const httpsServer = new OAuthServer(0, '/callback', '127.0.0.1', { key: 'dummy-key', cert: 'dummy-cert' });
        expect(httpsServer.isHttps).to.equal(true);
    });

    describe('parseCallbackInput()', () => {
        it('should extract code and validate state from a full callback URL', () => {
            const result = OAuthServer.parseCallbackInput(
                'https://io.example.com:3456/callback?state=abc123&code=my-auth-code',
                'abc123'
            );
            expect(result).to.deep.equal({ code: 'my-auth-code', stateValidated: true });
        });

        it('should reject mismatched state parameter', () => {
            expect(() => OAuthServer.parseCallbackInput(
                'https://io.example.com:3456/callback?state=wrong&code=my-auth-code',
                'expected'
            )).to.throw('OAuth state mismatch');
        });

        it('should reject OAuth error response parameters', () => {
            expect(() => OAuthServer.parseCallbackInput(
                'https://io.example.com:3456/callback?error=invalid_scope&error_description=Bad+scope'
            )).to.throw('OAuth Error: invalid_scope (Bad scope)');
        });

        it('should reject URL without code parameter', () => {
            expect(() => OAuthServer.parseCallbackInput(
                'https://io.example.com:3456/callback?state=abc123'
            )).to.throw('Kein Authorization Code');
        });

        it('should accept a raw authorization code as fallback', () => {
            const result = OAuthServer.parseCallbackInput('raw-code-xyz', 'abc123');
            expect(result).to.deep.equal({ code: 'raw-code-xyz', stateValidated: false });
        });
    });
});
