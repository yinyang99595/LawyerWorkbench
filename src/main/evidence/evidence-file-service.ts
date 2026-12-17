import { fileCopy } from '../storage/file-copy';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import type { FileStorageService } from '../storage/file-storage-service';
import { DatabaseService, type SqlParameter } from '../database/database-connection';
import { WorkspaceMutationCoordinator } from '../storage/workspace-mutation-coordinator';

type Pending = { sourcePath:string; originalFileName:string; mimeType:string|null; fileSize:number; expiresAt:number };
export interface EvidenceFileRecord { id:string; evidenceId:string; originalFileName:string; mimeType:string|null; fileSize:number; sha256:string; deletedAt:string|null; }
const allowed = new Set(['.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx','.txt','.jpg','.jpeg','.png']);

export class EvidenceFileService {
  private readonly pending=new Map<string,Pending>();
  public constructor(private readonly database:DatabaseService,private readonly files:FileStorageService,private readonly mutations:WorkspaceMutationCoordinator){}
  async selectFile(){const {dialog}=await import('electron');const picked=await dialog.showOpenDialog({title:'选择证据文件',properties:['openFile','multiSelections'],filters:[{name:'支持的证据文件',extensions:[...allowed].map(x=>x.slice(1))}]});return Promise.all(picked.filePaths.map(path=>this.prepare(path)));}
  async prepare(sourcePath:string){const ext=extname(sourcePath).toLowerCase();if(!allowed.has(ext))throw new Error('不支持该证据文件类型。');const info=await import('node:fs/promises').then(x=>x.stat(sourcePath));if(!info.isFile())throw new Error('只能选择普通文件。');const token=randomUUID();const result={uploadToken:token,originalFileName:sourcePath.split(/[\\/]/).pop()??'未命名文件',mimeType:mime(ext),fileSize:info.size};this.pending.set(token,{...result,sourcePath,expiresAt:Date.now()+900000});return result;}
  async add(evidenceId:string,uploadToken:string){const p=this.pending.get(uploadToken);this.pending.delete(uploadToken);if(!p||p.expiresAt<Date.now())throw new Error('文件选择已过期。');const id=randomUUID(),now=new Date().toISOString();await this.mutations.createFile({entityType:'evidence-file',entityId:id,sourcePath:p.sourcePath,mimeType:p.mimeType??undefined},(tx,stored)=>{const e=tx.select<{id:string}>('SELECT id FROM evidence WHERE id=? AND deleted_at IS NULL',[evidenceId])[0];if(!e)throw new Error('证据不存在或已删除。');tx.run('INSERT INTO evidence_files (id,evidence_id,storage_key,original_file_name,mime_type,file_size,sha256,created_at,deleted_at) VALUES (?,?,?,?,?,?,?,?,NULL)',[id,evidenceId,stored.storageKey,stored.originalName,stored.mimeType,stored.size,stored.sha256,now]);});return this.get(id);}
  async list(evidenceId:string){return this.database.read(tx=>tx.select<Record<string,SqlParameter>>('SELECT * FROM evidence_files WHERE evidence_id=? AND deleted_at IS NULL ORDER BY created_at DESC',[evidenceId]).map(row));}
  async listDeleted(evidenceId:string){return this.database.read(tx=>tx.select<Record<string,SqlParameter>>('SELECT * FROM evidence_files WHERE evidence_id=? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC',[evidenceId]).map(row));}
  async get(id:string){return this.database.read(tx=>{const r=tx.select<Record<string,SqlParameter>>('SELECT * FROM evidence_files WHERE id=?',[id])[0];return r?row(r):null;});}
  async remove(id:string){const f=await this.get(id);if(!f||f.deletedAt)throw new Error('证据文件不存在。');const storage=await this.database.read(tx=>tx.select<{storage_key:string}>('SELECT storage_key FROM evidence_files WHERE id=?',[id])[0]?.storage_key);if(!storage)throw new Error('证据文件不存在。');await this.mutations.deleteFile({entityType:'evidence-file',entityId:id,storageKey:storage},tx=>tx.run('UPDATE evidence_files SET deleted_at=? WHERE id=?',[new Date().toISOString(),id]));}
  async restore(id:string){const storage=await this.database.read(tx=>tx.select<{storage_key:string}>('SELECT storage_key FROM evidence_files WHERE id=? AND deleted_at IS NOT NULL',[id])[0]?.storage_key);if(!storage)throw new Error('证据文件未删除。');await this.mutations.restoreFile({entityType:'evidence-file',entityId:id,storageKey:storage},tx=>tx.run('UPDATE evidence_files SET deleted_at=NULL WHERE id=?',[id]));return this.get(id);}
  async open(id: string, exporting = false) {
    const record = await this.database.read(tx => tx.select<{ storageKey: string; originalFileName: string; fileSize: number; sha256: string }>(
      'SELECT storage_key AS storageKey, original_file_name AS originalFileName, file_size AS fileSize, sha256 FROM evidence_files WHERE id=? AND deleted_at IS NULL', [id])[0]);
    if (!record) throw new Error('证据文件不存在。');
    return fileCopy(this.files, record, exporting);
  }
}
function mime(ext:string){return ext==='.pdf'?'application/pdf':ext==='.txt'?'text/plain':ext==='.png'?'image/png':ext==='.jpg'||ext==='.jpeg'?'image/jpeg':null;}
function row(r:Record<string,SqlParameter>):EvidenceFileRecord{return{id:r.id as string,evidenceId:r.evidence_id as string,originalFileName:r.original_file_name as string,mimeType:r.mime_type as string|null,fileSize:Number(r.file_size),sha256:r.sha256 as string,deletedAt:r.deleted_at as string|null};}
