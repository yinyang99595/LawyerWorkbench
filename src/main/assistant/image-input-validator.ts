import { resolveModelImageCapability, type AiImageInput, type AiImageMediaType, type AiProviderId } from '../../shared/ai';
import { ToolExecutionError } from './tool-registry';

export interface ValidatedImage {
  mediaType: AiImageMediaType;
  byteLength: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

/** 按真实文件内容（魔数）识别类型，不信任扩展名或渲染进程声明的 MIME。 */
export function sniffImageMediaType(bytes: Uint8Array): AiImageMediaType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, JPEG_SIGNATURE)) return 'image/jpeg';
  if (bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/** 显式识别 SVG（XML 文本），用于给出“不支持 SVG”的明确原因。 */
export function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 2048))).toLowerCase();
  return /<svg[\s>]/.test(head) && !head.includes('\u0000');
}

export function decodeStrictBase64(dataBase64: string): Buffer | null {
  if (!dataBase64 || dataBase64.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) return null;
  const buffer = Buffer.from(dataBase64, 'base64');
  if (buffer.length === 0) return null;
  // 严格校验：重新编码必须与原串一致，避免 Node 宽松解码吞掉非法字符。
  if (buffer.toString('base64') !== dataBase64) return null;
  return buffer;
}

function formatBytes(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return `${Number.isInteger(mib) ? mib : Number(mib.toFixed(1))} MB`;
}

/**
 * 主进程图片输入校验（第二道防线）：
 * - 只接受受支持 MIME 的 base64 数据，不接受任何文件路径；
 * - 按模型图片能力与官方/本地更严格限制校验数量、单张与总大小、格式；
 * - 按真实字节魔数校验内容，拒绝 SVG、伪造 MIME 与损坏数据。
 */
export function validateRequestImages(provider: AiProviderId, model: string, images: AiImageInput[]): ValidatedImage[] {
  if (images.length === 0) return [];
  const capability = resolveModelImageCapability(provider, model);
  if (!capability.supported) {
    throw new ToolExecutionError('当前模型尚未核实支持图片输入，请切换支持图片的模型后再发送。', 'validation');
  }
  const { limits } = capability;
  if (images.length > limits.maxImages) {
    throw new ToolExecutionError(`一次最多发送 ${limits.maxImages} 张图片，请移除多余图片后重试。`, 'validation');
  }
  let totalBytes = 0;
  const validated: ValidatedImage[] = [];
  for (const image of images) {
    const bytes = decodeStrictBase64(image.dataBase64);
    if (!bytes) {
      throw new ToolExecutionError('图片数据无效，请移除后重新添加图片。', 'validation');
    }
    const sniffed = sniffImageMediaType(bytes);
    if (!sniffed && looksLikeSvg(bytes)) {
      throw new ToolExecutionError('不支持 SVG 图片，请转换为 PNG / JPEG / WebP 后再添加。', 'validation');
    }
    if (!sniffed) {
      throw new ToolExecutionError('图片内容无法识别或不受支持，仅支持 PNG / JPEG / WebP。', 'validation');
    }
    if (sniffed !== image.mediaType) {
      throw new ToolExecutionError('图片声明的格式与真实内容不一致，请重新添加图片。', 'validation');
    }
    if (!limits.mediaTypes.includes(sniffed)) {
      const labels: Record<AiImageMediaType, string> = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' };
      throw new ToolExecutionError(`当前模型不支持 ${labels[sniffed]} 图片，请使用 ${limits.mediaTypes.map((type) => labels[type]).join(' / ')}。`, 'validation');
    }
    if (bytes.length > limits.maxImageBytes) {
      throw new ToolExecutionError(`单张图片不能超过 ${formatBytes(limits.maxImageBytes)}（当前模型与本地限制中更严格的值）。`, 'validation');
    }
    totalBytes += bytes.length;
    if (totalBytes > limits.maxTotalImageBytes) {
      throw new ToolExecutionError(`图片总大小不能超过 ${formatBytes(limits.maxTotalImageBytes)}，请减少图片数量后重试。`, 'validation');
    }
    validated.push({ mediaType: sniffed, byteLength: bytes.length });
  }
  return validated;
}
