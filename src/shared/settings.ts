import { z } from 'zod';

export const themeTransitionSchema = z.enum(['ink', 'icon']);

/** 液态金属标题材质：默认银色；off 为关闭（普通文字）。 */
export const TITLE_MATERIALS = ['silver', 'blue', 'amber', 'pearl', 'off'] as const;
export const titleMaterialSchema = z.enum(TITLE_MATERIALS);

export const appConfigurationSchema = z.object({
  version: z.literal(1),
  language: z.literal('zh-CN'),
  theme: z.enum(['system', 'light', 'dark']),
  // 0.3.0 新增：主题切换动画。旧版配置缺少此字段时默认水墨扩散。
  themeTransition: themeTransitionSchema.default('ink'),
  // 0.3.1 新增：液态金属标题材质。旧版配置缺少此字段时默认银色。
  titleMaterial: titleMaterialSchema.default('silver'),
  backupDirectory: z.string().nullable()
});

export const settingsUpdateSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  themeTransition: themeTransitionSchema.optional(),
  titleMaterial: titleMaterialSchema.optional()
});

export type AppConfiguration = z.infer<typeof appConfigurationSchema>;
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
export type ThemeTransition = z.output<typeof themeTransitionSchema>;
export type TitleMaterial = z.output<typeof titleMaterialSchema>;

export interface BackupSummary {
  createdAt: string;
  databaseSchemaVersion: number;
  entryCount: number;
}
