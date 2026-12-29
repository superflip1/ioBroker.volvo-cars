import globals from "globals";
import js from "@eslint/js";

export default [
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "commonjs",
            globals: {
                ...globals.node,
                ...globals.mocha
            }
        },
        rules: {
            "indent": [
                "error",
                4,
                {
                    "SwitchCase": 1
                }
            ],
            "no-console": "off",
            "no-unused-vars": [
                "error",
                {
                    "ignoreRestSiblings": true,
                    "argsIgnorePattern": "^_"
                }
            ],
            "no-var": "error",
            "prefer-const": "error",
            "quotes": [
                "error",
                "single",
                {
                    "avoidEscape": true,
                    "allowTemplateLiterals": true
                }
            ],
            "semi": [
                "error",
                "always"
            ]
        }
    },
    {
        ignores: [
            "node_modules/**",
            ".dev-server/**",
            "test/**",
            "build/**",
            "admin/build/**"
        ]
    }
];
