import { z } from 'zod';
import { APPLICATION_VERSION } from '../shared/application-identity';
import type { ActivityStore } from './storage/activity-store';

const repository = 'yinyang99595/LawyerWorkbench';
export const releasesPage = 'https://github.com/' + repository + '/releases/latest';
const release = z.object({
  tag_name: z.string().regex(/^v?(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/),
  draft: z.literal(false), prerelease: z.literal(false),
  assets: z.array(z.object({ name: z.string(), state: z.string(), size: z.number() }))
});

export async function latest(request = fetch) {
  const response = await request('https://api.github.com/repos/' + repository + '/releases/latest', {
    signal: AbortSignal.timeout(10000), redirect: 'error', credentials: 'omit',
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LawyerWorkbench' }
  });
  if (!response.ok) throw new Error('无法访问更新服务。');
  const data = release.parse(await response.json());
  const version = data.tag_name.replace(/^v/, '');
  const executable = 'LawyerWorkbench-Setup-' + version + '.exe';
  if (!data.assets.some(asset => asset.name === executable && asset.state === 'uploaded' && asset.size > 0)) {
    throw new Error('新版安装包尚未就绪。');
  }
  const current = APPLICATION_VERSION.split('.').map(Number);
  const next = version.split('.').map(Number);
  const index = next.findIndex((n, i) => n !== current[i]);
  return { version, available: index >= 0 && next[index] > current[index] };
}

export class UpdateChecker {
  private pending?: ReturnType<typeof latest>;
  constructor(private readonly store: Pick<ActivityStore, 'get' | 'checked'>, private readonly query = latest) {}
  async check(automatic: boolean) {
    let skipped: string | undefined;
    if (automatic) {
      const state = await this.store.get();
      const { checkOnStart, checkedAt } = state;
      skipped = state.skipped;
      if (!checkOnStart || (checkedAt && Date.now() >= checkedAt && Date.now() - checkedAt < 86400000)) return null;
    }
    if (!this.pending) {
      this.pending = this.query().then(async result => {
        await this.store.checked();
        return result;
      }).finally(() => { this.pending = undefined; });
    }
    const result = await this.pending;
    return automatic && result.version === skipped ? null : result;
  }
}
