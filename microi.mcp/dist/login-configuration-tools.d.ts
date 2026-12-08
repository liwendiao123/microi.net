import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MicroiClient } from './microi-client.js';
export declare const loginMethodKeys: readonly ["Password", "Sms", "Passkey", "Totp", "Microi", "Gitee", "WeChat", "WeCom", "GitHub", "DingTalk", "Feishu", "Sso", "Face", "AccessKey"];
type LoginMethod = typeof loginMethodKeys[number];
type ToolContext = {
    osClient: string;
    apiBaseUrl: string;
};
type LoginGuide = {
    Method: LoginMethod;
    Name: string;
    Settings: string[];
    PrivateSettings: string[];
    SecretKeys: string[];
    UserAction: string;
    ProviderConsole: string;
    Scope?: string;
    MinimumVersion?: string;
    ApplicationDependencies: string[];
};
export declare const loginConfigurationGuides: readonly LoginGuide[];
export declare function registerLoginConfigurationTools(server: McpServer, client: MicroiClient, context: ToolContext): void;
export {};
//# sourceMappingURL=login-configuration-tools.d.ts.map