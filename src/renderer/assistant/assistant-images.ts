import {
  AI_IMAGE_LOCAL_LIMITS,
  AI_IMAGE_MEDIA_TYPES,
  type AiImageLimits,
  type AiImageMediaType
} from '../../shared/ai';

export interface PendingImage {
  id: string;
  name: string;
  size: number;
  mediaType: AiImageMediaType;
  dataBase64: string;
  previewUrl: string;
}

export interface RejectedImage {
  id: string;
  name: string;
  reason: string;
}

export interface AddImagesResult {
  accepted: PendingImage[];
  rejected: RejectedImage[];
}

const MEDIA_LABELS: Record<AiImageMediaType, string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP'
};

export function imageMediaLabel(type: AiImageMediaType): string {
  return MEDIA_LABELS[type];
}

export function formatImageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mib = bytes / (1024 * 1024);
  return `${Number.isInteger(mib) ? mib : Number(mib.toFixed(1))} MB`;
}

export function defaultImageLimits(): AiImageLimits {
  return {
    maxImages: AI_IMAGE_LOCAL_LIMITS.maxImages,
    maxImageBytes: AI_IMAGE_LOCAL_LIMITS.maxImageBytes,
    maxTotalImageBytes: AI_IMAGE_LOCAL_LIMITS.maxTotalImageBytes,
    mediaTypes: AI_IMAGE_MEDIA_TYPES
  };
}

export function mediaTypeSupported(mediaType: string, limits: AiImageLimits): mediaType is AiImageMediaType {
  return (limits.mediaTypes as readonly string[]).includes(mediaType);
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

export function sniffImageMediaType(bytes: Uint8Array): AiImageMediaType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

export function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 2048))).toLowerCase();
  return /<svg[\s>]/.test(head) && !head.includes('\u0000');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

let imageIdCounter = 0;
function nextImageId(): string {
  imageIdCounter += 1;
  return `attachment-${Date.now()}-${imageIdCounter}`;
}

/**
 * 浏览器端图片预校验（与主进程校验规则一致，用于即时、逐条说明拒绝原因）：
 * 实际类型按字节魔数判断，明确拒绝 SVG；同一批中合格文件继续接收，不受失败项影响。
 */
export async function acceptImageFiles(
  files: File[],
  existing: PendingImage[],
  limits: AiImageLimits,
  existingTotalBytes?: number
): Promise<AddImagesResult> {
  const accepted: PendingImage[] = [];
  const rejected: RejectedImage[] = [];
  let count = existing.length;
  let totalBytes = existingTotalBytes ?? existing.reduce((sum, item) => sum + item.size, 0);
  const allowedLabels = limits.mediaTypes.map(imageMediaLabel).join(' / ');

  for (const file of files) {
    const name = file.name || '未命名图片';
    const reject = (reason: string) => rejected.push({ id: nextImageId(), name, reason });
    if (file.size <= 0) { reject('文件为空，无法作为图片发送。'); continue; }
    if (file.size > limits.maxImageBytes) {
      reject(`单张图片不能超过 ${formatImageSize(limits.maxImageBytes)}（当前文件 ${formatImageSize(file.size)}）。`);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      reject('无法读取图片内容，请重新选择。');
      continue;
    }
    const sniffed = sniffImageMediaType(bytes);
    if (!sniffed) {
      if (looksLikeSvg(bytes) || /\.svg$/i.test(name) || file.type === 'image/svg+xml') {
        reject('不支持 SVG 图片，请转换为 PNG / JPEG / WebP 后再添加。');
      } else if (file.type && !AI_IMAGE_MEDIA_TYPES.includes(file.type as AiImageMediaType)) {
        reject(`不支持的格式 ${file.type}，仅支持 PNG / JPEG / WebP（不支持 SVG）。`);
      } else {
        reject('无法识别为受支持的图片内容，仅支持 PNG / JPEG / WebP。');
      }
      continue;
    }
    if (!mediaTypeSupported(sniffed, limits) || !limits.mediaTypes.includes(sniffed)) {
      reject(`当前模型不支持 ${imageMediaLabel(sniffed)} 图片，可用格式：${allowedLabels}。`);
      continue;
    }
    if (count >= limits.maxImages) {
      reject(`超过了最多 ${limits.maxImages} 张的上限。`);
      continue;
    }
    if (totalBytes + file.size > limits.maxTotalImageBytes) {
      reject(`加入后图片总大小将超过 ${formatImageSize(limits.maxTotalImageBytes)}。`);
      continue;
    }
    let previewUrl = '';
    try {
      previewUrl = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
    } catch { previewUrl = ''; }
    let dataBase64 = '';
    try {
      dataBase64 = bytesToBase64(bytes);
    } catch {
      if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch { /* 忽略 */ } }
      reject('图片编码失败，请重新选择。');
      continue;
    }
    accepted.push({ id: nextImageId(), name, size: file.size, mediaType: sniffed, dataBase64, previewUrl });
    count += 1;
    totalBytes += file.size;
  }
  return { accepted, rejected };
}

/** 当前模型有效限制下，已添加图片是否存在不兼容项（切换模型后即时提示并禁用发送）。 */
export function describeImageModelIssue(images: PendingImage[], limits: AiImageLimits, mediaTypes: ReadonlyArray<AiImageMediaType>): string | null {
  if (images.length === 0) return null;
  if (images.length > limits.maxImages) return `当前模型最多支持 ${limits.maxImages} 张图片，请移除多余图片。`;
  const unsupportedType = images.find((image) => !mediaTypes.includes(image.mediaType));
  if (unsupportedType) {
    const allowed = mediaTypes.map(imageMediaLabel).join(' / ');
    return `当前模型不支持 ${imageMediaLabel(unsupportedType.mediaType)} 图片，可用格式：${allowed}。请移除该图片或切换模型。`;
  }
  const oversized = images.find((image) => image.size > limits.maxImageBytes);
  if (oversized) return `当前模型单张图片不能超过 ${formatImageSize(limits.maxImageBytes)}，请移除超限图片或切换模型。`;
  const total = images.reduce((sum, image) => sum + image.size, 0);
  if (total > limits.maxTotalImageBytes) return `当前模型图片总大小不能超过 ${formatImageSize(limits.maxTotalImageBytes)}，请减少图片后重试。`;
  return null;
}

export function extractClipboardImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  if (data.files && data.files.length > 0) {
    for (const file of Array.from(data.files)) {
      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(file.name)) files.push(file);
    }
    return files;
  }
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file && (file.type.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(file.name))) files.push(file);
    }
  }
  return files;
}
