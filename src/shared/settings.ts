import { z } from 'zod';

export const themeTransitionSchema = z.enum(['ink', 'icon']);

export const appConfigurationSchema = z.object({
  version: z.literal(1),
  language: z.literal('zh-CN'),
  theme: z.enum(['system', 'light', 'dark']),
  // 0.3.0 新增：主题切换动画。旧版配置缺少此字段时默认水墨扩散。
  themeTransition: themeTransitionSchema.default('ink'),
  backupDirectory: z.string().nullable()
});

export const settingsUpdateSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  themeTransition: themeTransitionSchema.optional()
});

export type AppConfiguration = z.infer<typeof appConfigurationSchema>;
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
export type ThemeTransition = z.output<typeof themeTransitionSchema>;

export interface BackupSummary {
  createdAt: string;
  databaseSchemaVersion: number;
  entryCount: number;
}
