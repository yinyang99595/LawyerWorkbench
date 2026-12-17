export const actions = ['案件', '客户', '任务', '日程', '文书', '证据'] as const;
export type QuickAction = typeof actions[number];
export type Visit = { type: '案件' | '客户'; id: string };
