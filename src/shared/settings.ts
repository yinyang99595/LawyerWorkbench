import { z } from 'zod';

export const appConfigurationSchema = z.object({
  version: z.literal(1),
  language: z.literal('zh-CN'),
  theme: z.enum(['system', 'light', 'dark']),
  backupDirectory: z.string().nullable()
});

export const settingsUpdateSchema = z.object({
  theme: z.enum(['system', 'light', 'dark'])
});

export type AppConfiguration = z.infer<typeof appConfigurationSchema>;
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;

export interface BackupSummary {
  createdAt: string;
  databaseSchemaVersion: number;
  entryCount: number;
}
