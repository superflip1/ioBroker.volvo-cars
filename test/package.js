'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');

const REQUIRED_LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];

function collectScopeKeys(node, found = new Set()) {
    if (!node || typeof node !== 'object') {
        return found;
    }
    for (const [key, value] of Object.entries(node)) {
        if (key.startsWith('scope_')) {
            found.add(key);
        }
        if (value && typeof value === 'object') {
            collectScopeKeys(value, found);
        }
    }
    return found;
}

describe('Package Files', () => {
    let packageJson;
    let ioPackage;
    let jsonConfig;
    let mainJs;

    before(() => {
        packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
        ioPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '../io-package.json'), 'utf8'));
        jsonConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '../admin/jsonConfig.json'), 'utf8'));
        mainJs = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
    });

    describe('package.json', () => {
        it('should have lowercase iobroker.volvo-cars name', () => {
            expect(packageJson.name).to.equal('iobroker.volvo-cars');
        });

        it('should have valid version', () => {
            expect(packageJson.version).to.match(/^\d+\.\d+\.\d+$/);
        });

        it('should have required dependencies', () => {
            expect(packageJson.dependencies).to.have.property('@iobroker/adapter-core');
            expect(packageJson.dependencies).to.have.property('axios');
        });

        it('should have main entry point', () => {
            expect(packageJson.main).to.equal('main.js');
        });

        it('should have required scripts', () => {
            expect(packageJson.scripts).to.have.property('test');
            expect(packageJson.scripts).to.have.property('test:integration');
            expect(packageJson.scripts).to.have.property('lint');
            expect(packageJson.scripts).to.have.property('release');
            expect(packageJson.scripts.lint).to.include('eslint');
        });

        it('should require Node.js >= 22 and not duplicate mocha/chai', () => {
            expect(packageJson.engines.node).to.match(/>=22/);
            expect(packageJson.devDependencies).to.not.have.property('chai');
            expect(packageJson.devDependencies).to.not.have.property('mocha');
            expect(packageJson.devDependencies).to.have.property('@alcalzone/release-script-plugin-manual-review');
        });
    });

    describe('io-package.json', () => {
        it('should have adapter name volvo-cars without iobroker. prefix', () => {
            expect(ioPackage.common.name).to.equal('volvo-cars');
        });

        it('should have valid version matching package.json', () => {
            expect(ioPackage.common.version).to.equal(packageJson.version);
        });

        it('should have required common fields', () => {
            expect(ioPackage.common).to.have.property('titleLang');
            expect(ioPackage.common).to.have.property('desc');
            expect(ioPackage.common).to.have.property('authors');
            expect(ioPackage.common).to.have.property('licenseInformation');
            expect(ioPackage.common.licenseInformation.license).to.equal('MIT');
            expect(ioPackage.common).to.have.property('platform');
            expect(ioPackage.common).to.have.property('mode');
            expect(ioPackage.common).to.have.property('type');
        });

        it('should have all 11 languages in titleLang, desc, and news', () => {
            expect(ioPackage.common.titleLang).to.include.all.keys(REQUIRED_LANGUAGES);
            expect(ioPackage.common.desc).to.include.all.keys(REQUIRED_LANGUAGES);
            for (const [ver, entry] of Object.entries(ioPackage.common.news)) {
                expect(entry, `news[${ver}] missing languages`).to.include.all.keys(REQUIRED_LANGUAGES);
            }
        });

        it('should be configured as daemon mode and cloud connection', () => {
            expect(ioPackage.common.mode).to.equal('daemon');
            expect(ioPackage.common.connectionType).to.equal('cloud');
            expect(ioPackage.common.messagebox).to.equal(true);
        });

        it('should have required native config fields including non-localhost HTTPS callback and encryptedNative', () => {
            expect(ioPackage.native).to.have.property('clientId');
            expect(ioPackage.native).to.have.property('clientSecret');
            expect(ioPackage.native).to.have.property('vccApiKey');
            expect(ioPackage.native.redirectUri).to.equal('https://your-iobroker.example.com:3456/callback');
            expect(ioPackage.native.oauthPort).to.equal(3456);
            expect(ioPackage.native.oauthBindAddress).to.equal('0.0.0.0');
            expect(ioPackage.native.secure).to.equal(true);
            expect(ioPackage.native).to.have.property('certPublic', 'defaultPublic');
            expect(ioPackage.native).to.have.property('certPrivate', 'defaultPrivate');
            expect(ioPackage.native).to.have.property('certChained', '');
            expect(ioPackage.native).to.have.property('leCollection', '');
            expect(ioPackage.native).to.have.property('manualCallbackUrl', '');
            expect(ioPackage.native).to.not.have.property('pendingCodeVerifier');
            expect(ioPackage.native).to.not.have.property('pendingOAuthState');

            expect(ioPackage.protectedNative).to.include('manualCallbackUrl');
            expect(ioPackage.protectedNative).to.not.include('pendingCodeVerifier');
            expect(ioPackage.protectedNative).to.not.include('pendingOAuthState');
            expect([...ioPackage.encryptedNative].sort()).to.deep.equal([...ioPackage.protectedNative].sort());
        });

        it('should have exact 32 Volvo Portal scopes with expected defaults and no legacy scopes', () => {
            const expectedFalse = [
                'scope_conve_honk_flash',
                'scope_conve_unlock',
                'scope_energy_device_user_id_token_readwrite',
                'scope_energy_device_wallbox_write',
                'scope_energy_device_wallbox_control'
            ];
            const scopeKeys = Object.keys(ioPackage.native).filter((k) => k.startsWith('scope_'));

            expect(scopeKeys).to.have.lengthOf(32);
            expect(scopeKeys.filter((k) => k.startsWith('scope_exve_'))).to.be.empty;
            expect(scopeKeys).to.not.include('scope_vehicle_attributes');

            for (const key of scopeKeys) {
                if (expectedFalse.includes(key)) {
                    expect(ioPackage.native[key], `${key} should default to false`).to.equal(false);
                } else {
                    expect(ioPackage.native[key], `${key} should default to true`).to.equal(true);
                }
            }
        });
    });

    describe('Main Files & Publishing Artifacts', () => {
        it('should not contain removed unused unit settings', () => {
            expect(ioPackage.native).to.not.have.property('energyConsumptionUnit');
            expect(ioPackage.native).to.not.have.property('fuelConsumptionUnit');
            expect(jsonConfig.items.tab_credentials.items).to.not.have.property('energyConsumptionUnit');
            expect(jsonConfig.items.tab_credentials.items).to.not.have.property('fuelConsumptionUnit');
        });

        it('required adapter and CI/CD files should exist and legacy leftovers should be removed', () => {
            expect(fs.existsSync(path.join(__dirname, '../main.js'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../lib/oauth-server.js'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../admin/jsonConfig.json'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../README.md'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../docs/de/README.md'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../LICENSE'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../.gitattributes'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../.releaseconfig.json'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../.github/workflows/test-and-release.yml'))).to.be.true;
            expect(fs.existsSync(path.join(__dirname, '../test/integration.js'))).to.be.true;

            expect(fs.existsSync(path.join(__dirname, '../lib/volvo-api.js'))).to.be.false;
            expect(fs.existsSync(path.join(__dirname, '../DEVELOPMENT.md'))).to.be.false;
            expect(fs.existsSync(path.join(__dirname, '../QUICKSTART.md'))).to.be.false;
            expect(fs.existsSync(path.join(__dirname, '../SETUP.md'))).to.be.false;
        });
    });

    describe('Admin jsonConfig.json, i18n & Scope Parity', () => {
        it('should enable i18n and have 2 clean tabs (Configuration & Scopes) with all controls', () => {
            expect(jsonConfig.i18n).to.equal(true);
            expect(jsonConfig.type).to.equal('tabs');
            expect(Object.keys(jsonConfig.items)).to.deep.equal(['tab_credentials', 'tab_scopes']);
            expect(jsonConfig.items.tab_credentials.label).to.equal('Configuration');
            expect(jsonConfig.items).to.not.have.property('tab_settings');

            const creds = jsonConfig.items.tab_credentials.items;
            expect(creds).to.have.property('clientId');
            expect(creds).to.have.property('clientSecret');
            expect(creds).to.have.property('vccApiKey');
            expect(creds).to.have.property('vin');
            expect(creds).to.have.property('redirectUri');
            expect(creds.redirectUri.default).to.equal('https://your-iobroker.example.com:3456/callback');
            expect(creds).to.have.property('oauthPort');
            expect(creds.oauthPort.default).to.equal(3456);
            expect(creds).to.have.property('oauthBindAddress');
            expect(creds).to.have.property('secure');
            expect(creds).to.have.property('_certs');
            expect(creds._certs.type).to.equal('certificates');
            expect(creds).to.have.property('manualCallbackUrl');
            expect(creds).to.have.property('updateInterval');
            expect(creds._startOAuthBtn.type).to.equal('sendTo');
            expect(creds._startOAuthBtn.command).to.equal('startOAuth');
            expect(creds._startOAuthBtn.openUrl).to.equal(true);
            expect(creds._startOAuthBtn.window).to.equal('_blank');
            expect(creds._startOAuthBtn.useNative).to.equal(true);
            expect(creds.oauthUrl.type).to.equal('text');
            expect(creds.oauthUrl.readOnly).to.equal(true);
            expect(creds.oauthUrl.copyToClipboard).to.equal(true);
            expect(creds.oauthUrl.doNotSave).to.equal(true);
            expect(creds.oauthUrl.defaultSendTo).to.equal('getOAuthUrl');
        });

        it('should have identical translation keys across all 11 admin/i18n languages including all scope labels', () => {
            const enPath = path.join(__dirname, '../admin/i18n/en/translations.json');
            const enData = JSON.parse(fs.readFileSync(enPath, 'utf8'));
            const enKeys = Object.keys(enData).sort();

            for (const lang of REQUIRED_LANGUAGES) {
                const filePath = path.join(__dirname, `../admin/i18n/${lang}/translations.json`);
                expect(fs.existsSync(filePath), `missing translations for ${lang}`).to.be.true;
                const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                expect(Object.keys(data).sort(), `key mismatch in ${lang}`).to.deep.equal(enKeys);
            }

            const scopeItems = jsonConfig.items.tab_scopes.items;
            for (const [key, item] of Object.entries(scopeItems)) {
                if (key.startsWith('scope_')) {
                    if (key === 'scope_openid') {
                        expect(item.noTranslation, `${key} should remain translatable for its help text`).to.not.equal(true);
                        expect(enData, `missing en key for ${item.label}`).to.have.property(item.label);
                    } else {
                        expect(item.noTranslation, `${key} should set noTranslation: true`).to.equal(true);
                        expect(enData, `noTranslation key ${item.label} should not be in translations`).to.not.have.property(item.label);
                    }
                }
            }
        });

        it('should declare xs, sm, md, lg, xl on all non-header/non-divider jsonConfig items', () => {
            for (const tab of Object.values(jsonConfig.items)) {
                for (const [key, item] of Object.entries(tab.items)) {
                    if (item.type === 'header' || item.type === 'divider') {
                        continue;
                    }
                    expect(item, `${key} missing responsive attrs`).to.include.all.keys(['xs', 'sm', 'md', 'lg', 'xl']);
                }
            }
        });

        it('should use node: built-in prefixes and adapter timers in runtime code', () => {
            const oauthJs = fs.readFileSync(path.join(__dirname, '../lib/oauth-server.js'), 'utf8');
            expect(mainJs).to.not.match(/(?<!\.)\bsetInterval\s*\(/);
            expect(mainJs).to.not.match(/(?<!\.)\bsetTimeout\s*\(/);
            expect(oauthJs).to.not.match(/(?<!\.)\bsetTimeout\s*\(/);
            expect(mainJs).to.include("require('node:crypto')");
            expect(mainJs).to.include("require('node:fs')");
            expect(mainJs).to.include("require('node:path')");
            expect(oauthJs).to.include("require('node:http')");
            expect(oauthJs).to.include("require('node:https')");
        });

        it('should encrypt encryptedNative tokens before persisting via extendForeignObjectAsync', () => {
            expect(mainJs).to.include('this.encrypt(this.accessToken)');
            expect(mainJs).to.include('this.encrypt(this.refreshToken)');
            expect(mainJs).to.include('this.isUnloading = true;');
            expect(mainJs).to.include('async onUnload(callback)');
        });

        it('should use 2-column layout (md: 6) for all scope checkboxes in tab_scopes', () => {
            const scopeItems = jsonConfig.items.tab_scopes.items;
            const scopeEntries = Object.entries(scopeItems).filter(([key]) => key.startsWith('scope_'));
            expect(scopeEntries).to.have.lengthOf(32);
            for (const [key, item] of scopeEntries) {
                expect(item.md, `${key} should have md: 6`).to.equal(6);
            }
        });

        it('should keep 1:1 scope key parity across io-package.json, jsonConfig.json, and main.js', () => {
            const ioScopeKeys = new Set(Object.keys(ioPackage.native).filter((k) => k.startsWith('scope_')));
            const uiScopeKeys = collectScopeKeys(jsonConfig.items.tab_scopes.items);
            const scopeMappingMatch = mainJs.match(/const scopeMapping = \{([\s\S]*?)\n\s*\};/);
            expect(scopeMappingMatch, 'scopeMapping block not found in main.js').to.not.be.null;

            const mainScopeKeys = new Set();
            const keyRegex = /'(scope_[^']+)':/g;
            let match;
            while ((match = keyRegex.exec(scopeMappingMatch[1])) !== null) {
                mainScopeKeys.add(match[1]);
            }

            expect([...uiScopeKeys].sort()).to.deep.equal([...ioScopeKeys].sort());
            expect([...mainScopeKeys].sort()).to.deep.equal([...ioScopeKeys].sort());
        });
    });
});
