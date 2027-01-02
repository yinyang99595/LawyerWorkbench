export const APPLICATION_ID = 'com.personal-lawyer-workbench.app';
export const PACKAGE_NAME = 'personal-lawyer-workbench';
export const PRODUCT_NAME = '个人律师工作台';
export const APPLICATION_VERSION = '0.3.0';

export const WORKSPACE_IDENTITY_FORMAT_VERSION = 1;
export const WORKSPACE_LAYOUT_VERSION = 1;
export const CURRENT_SCHEMA_VERSION = 11;

export type WorkspaceEnvironment = 'production' | 'development' | 'test';

export function assertRuntimePackageName(environment: WorkspaceEnvironment, actualName: string): void {
  if (environment === 'production' && actualName !== PACKAGE_NAME) {
    throw new Error('应用运行时 packageName 与固定数据身份不一致。');
  }
}
