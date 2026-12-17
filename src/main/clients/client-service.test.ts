import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaseService } from '../cases/case-service';
import { DatabaseConnection } from '../database/database-connection';
import { ClientService } from './client-service';

const temporaryDirectories: string[] = [];
afterEach(async () => { await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });

const clientInput = { name: '华东制造有限公司', clientType: '企业', phone: '+86 21 5555 1234', email: 'contact@example.test', address: '上海市测试路 1 号', notes: '客户备注' };
const caseInput = { caseName: '采购合同争议', caseNumber: null, caseType: '合同', status: '审理中' as const, court: null, judge: null, filingDate: null, hearingDate: null, amount: null, description: null, notes: null };

describe('ClientService', () => {
  it('creates, updates, searches, filters, sorts and persists clients', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-clients-')); temporaryDirectories.push(root);
    const database = new DatabaseConnection(join(root, 'data', 'workbench.db')); await database.initialize();
    const clients = new ClientService(database);
    const created = await clients.create(clientInput);
    await clients.create({ ...clientInput, name: '个人客户', clientType: '个人', phone: null, email: null });
    expect((await clients.list({ query: '5555', scope: 'active', sortBy: 'name', sortDirection: 'asc', limit: 50, offset: 0 })).items[0]?.id).toBe(created.id);
    expect((await clients.list({ query: '', clientType: '个人', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(1);
    expect((await clients.update({ ...clientInput, id: created.id, name: '华东制造（更新）' })).name).toBe('华东制造（更新）');
    await database.close();
    const reopened = new DatabaseConnection(join(root, 'data', 'workbench.db')); await reopened.initialize();
    expect((await new ClientService(reopened).get(created.id))?.name).toBe('华东制造（更新)'.replace(')', '）'));
    await reopened.close();
  });

  it('keeps client-case associations through archive, soft delete and restore', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-clients-')); temporaryDirectories.push(root);
    const database = new DatabaseConnection(join(root, 'data', 'workbench.db')); await database.initialize();
    const clients = new ClientService(database); const cases = new CaseService(database);
    const client = await clients.create(clientInput);
    const firstCase = await cases.create({ ...caseInput, primaryClientId: client.id });
    const secondCase = await cases.create({ ...caseInput, caseName: '第二项采购合同争议', primaryClientId: client.id });
    expect((await clients.getCases(client)).map((record) => record.id).sort()).toEqual([firstCase.id, secondCase.id].sort());
    expect((await cases.get(firstCase.id))?.primaryClientId).toBe(client.id);

    await clients.archive(client);
    expect((await clients.list({ query: '', scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit: 50, offset: 0 })).total).toBe(0);
    await clients.unarchive(client);
    await clients.remove(client);
    expect((await clients.getCases(client)).length).toBe(2);
    await expect(cases.update({ ...caseInput, id: firstCase.id, primaryClientId: client.id })).rejects.toThrow('已删除');
    expect((await cases.get(firstCase.id))?.primaryClientId).toBe(client.id);
    await clients.restore(client);
    expect((await clients.getCases(client)).length).toBe(2);
    await cases.update({ ...caseInput, id: firstCase.id, primaryClientId: client.id });
    expect((await clients.getCases(client)).filter((record) => record.id === firstCase.id)).toHaveLength(1);
    await database.close();
  });

  it('validates sensitive contact fields and field lengths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plw-clients-')); temporaryDirectories.push(root);
    const database = new DatabaseConnection(join(root, 'data', 'workbench.db')); await database.initialize(); const clients = new ClientService(database);
    await expect(clients.create({ ...clientInput, name: ' ' })).rejects.toThrow('客户名称');
    await expect(clients.create({ ...clientInput, email: 'not-an-email' })).rejects.toThrow('邮箱格式');
    await expect(clients.create({ ...clientInput, phone: 'abc' })).rejects.toThrow('电话号码');
    await expect(clients.create({ ...clientInput, address: 'x'.repeat(501) })).rejects.toThrow('地址');
    await expect(clients.create({ ...clientInput, notes: 'x'.repeat(10001) })).rejects.toThrow('备注');
    await database.close();
  });
});
