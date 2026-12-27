export const SEARCH_SOURCE_TYPES = ['case', 'client', 'document', 'evidence', 'issue', 'task', 'calendar_event'] as const;

export type SearchSourceType = (typeof SEARCH_SOURCE_TYPES)[number];

export const SEARCH_SOURCE_LABELS: Record<SearchSourceType, string> = {
  case: '案件',
  client: '客户',
  document: '文书',
  evidence: '证据',
  issue: '争议焦点',
  task: '任务',
  calendar_event: '日程'
};

export const SEARCH_INDEX_VERSION = '1';

export const SEARCH_CHUNK_MAX_CHARS = 800;
export const SEARCH_CHUNK_MIN_CHARS = 500;
export const SEARCH_CHUNK_OVERLAP_CHARS = 80;

export interface SearchIndexSummary {
  processed: number;
  indexed: number;
  removed: number;
  skipped: number;
  failed: number;
  chunkCount: number;
}

export interface SearchIndexStats {
  chunkCount: number;
  sourceCount: number;
  dirtyCount: number;
  initialized: boolean;
}

export interface IndexedSourceInfo {
  sourceType: SearchSourceType;
  sourceId: string;
  caseId: string | null;
  sourceTitle: string;
  updatedAt: string;
}