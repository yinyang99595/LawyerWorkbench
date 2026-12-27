import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  CASE_MEMORY_LIMIT,
  defaultUiPreferences,
  uiPreferencesPatchSchema,
  uiPreferencesSchema,
  type UiPreferences,
  type UiPreferencesPatch
} from '../../shared/ui-preferences';
import type { WorkspaceMaintenanceGate } from './workspace-maintenance-gate';

export class UiPreferencesStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();

  public constructor(root: string, private readonly gate: WorkspaceMaintenanceGate) {
    this.path = join(root, 'ui-preferences.json');
  }

  public async get(): Promise<UiPreferences> {
    await this.queue;
    return this.read();
  }

  public async update(patch: UiPreferencesPatch): Promise<UiPreferences> {
    const parsed = uiPreferencesPatchSchema.parse(patch);
    return this.gate.withShared(() => this.merge(parsed));
  }

  public async resetHomeLayout(): Promise<UiPreferences> {
    return this.gate.withShared(() => this.merge({ home: defaultUiPreferences().home }));
  }

  private async merge(patch: UiPreferencesPatch): Promise<UiPreferences> {
    const operation = this.queue.then(async () => {
      const current = await this.read();
      const next: UiPreferences = {
        version: 1,
        home: patch.home ?? current.home,
        table: {
          density: patch.table?.density ?? current.table.density,
          columnWidths: { ...current.table.columnWidths, ...(patch.table?.columnWidths ?? {}) }
        },
        workspace: {
          railWidth: patch.workspace?.railWidth ?? current.workspace.railWidth,
          auxCollapsed: patch.workspace?.auxCollapsed ?? current.workspace.auxCollapsed
        },
        caseTabs: {
          pinned: patch.caseTabs?.pinned ?? current.caseTabs.pinned,
          open: patch.caseTabs?.open ?? current.caseTabs.open,
          recentlyClosed: patch.caseTabs?.recentlyClosed ?? current.caseTabs.recentlyClosed
        },
        caseMemory: capCaseMemory({ ...current.caseMemory, ...(patch.caseMemory ?? {}) }),
        // 旧版草稿区只读兼容待迁移；不再按 60 条截断，避免迁移前丢数据。
        taskDrafts: mergeTaskDrafts(current.taskDrafts, patch.taskDrafts)
      };
      const validated = uiPreferencesSchema.parse(next);
      const temp = this.path + '.' + randomUUID();
      try {
        await writeFile(temp, JSON.stringify(validated, null, 2), { flag: 'wx', mode: 0o600 });
        await rename(temp, this.path);
      } finally {
        await rm(temp, { force: true }).catch(() => undefined);
      }
      return validated;
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  private async read(): Promise<UiPreferences> {
    try {
      return uiPreferencesSchema.parse(JSON.parse(await readFile(this.path, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError || error instanceof z.ZodError) {
        return defaultUiPreferences();
      }
      throw new Error('界面偏好读取失败，请检查工作区权限。');
    }
  }
}

function capCaseMemory(memory: UiPreferences['caseMemory']): UiPreferences['caseMemory'] {
  const entries = Object.entries(memory).sort((left, right) => right[1].updatedAt.localeCompare(left[1].updatedAt));
  return Object.fromEntries(entries.slice(0, CASE_MEMORY_LIMIT));
}

function mergeTaskDrafts(current: UiPreferences['taskDrafts'], patch: UiPreferencesPatch['taskDrafts']): UiPreferences['taskDrafts'] {
  const merged: UiPreferences['taskDrafts'] = { ...current };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

