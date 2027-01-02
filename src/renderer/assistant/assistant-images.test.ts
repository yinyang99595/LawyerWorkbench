// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import {
  AI_IMAGE_LOCAL_LIMITS,
  resolveModelImageCapability,
  type AiImageLimits
} from '../../shared/ai';
import {
  acceptImageFiles,
  defaultImageLimits,
  describeImageModelIssue,
  extractClipboardImageFiles,
  formatImageSize,
  sniffImageMediaType,
  type PendingImage
} from './assistant-images';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 8]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

function fileOf(bytes: Uint8Array, name: string, type = ''): File {
  const file = new File([bytes], name, { type });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    });
  }
  return file;
}

function pending(overrides: Partial<PendingImage> = {}): PendingImage {
  return {
    id: 'a1',
    name: 'a.png',
    size: PNG.length,
    mediaType: 'image/png',
    dataBase64: 'AAAA',
    previewUrl: 'blob:a',
    ...overrides
  };
}

beforeEach(() => {
  let counter = 0;
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => `blob:preview-${++counter}`) });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});

it('本地图片默认限制为 6 张 / 单张 8MB / 总计 24MB / PNG、JPEG、WebP；逐模型取官方与本地更严格值', () => {
  expect(AI_IMAGE_LOCAL_LIMITS).toMatchObject({
    maxImages: 6,
    maxImageBytes: 8 * 1024 * 1024,
    maxTotalImageBytes: 24 * 1024 * 1024,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp']
  });
  const deepseek = resolveModelImageCapability('deepseek', 'deepseek-flash');
  expect(deepseek).toMatchObject({ supported: true, verifiedOn: '2027-01-02', limits: { maxImages: 6, maxImageBytes: 8 * 1024 * 1024 } });
  // 官方文档明确“图像理解：不支持”，且自定义/未核实模型一律不开放图片。
  expect(resolveModelImageCapability('deepseek', 'deepseek-v4-pro').supported).toBe(false);
  expect(resolveModelImageCapability('deepseek', 'custom-unknown-model').supported).toBe(false);
  expect(resolveModelImageCapability('openai', 'gpt-6.2-sol').supported).toBe(true);
  expect(resolveModelImageCapability('anthropic', 'claude-sonnet-5-6').limits.maxImageBytes).toBe(7_864_320);
  expect(resolveModelImageCapability('anthropic', 'claude-opus-5-6').limits.maxImages).toBe(6);
  const zhipu = resolveModelImageCapability('zhipu', 'glm-5.3-flash');
  expect(zhipu.limits).toMatchObject({ maxImages: 6, maxImageBytes: 5 * 1024 * 1024, mediaTypes: ['image/png', 'image/jpeg'] });
  expect(resolveModelImageCapability('zhipu', 'glm-5.4').limits.mediaTypes).toEqual(['image/png', 'image/jpeg']);
  expect(resolveModelImageCapability('gemini', 'gemini-3.8-flash').supported).toBe(true);
  expect(resolveModelImageCapability('qwen', 'qwen4-max').supported).toBe(true);
  expect(resolveModelImageCapability('kimi', 'kimi-k2.6').supported).toBe(true);
});

it('按真实字节魔数识别 PNG / JPEG / WebP，格式展示与大小格式稳定', () => {
  expect(sniffImageMediaType(PNG)).toBe('image/png');
  expect(sniffImageMediaType(JPEG)).toBe('image/jpeg');
  expect(sniffImageMediaType(WEBP)).toBe('image/webp');
  expect(sniffImageMediaType(SVG)).toBeNull();
  expect(formatImageSize(512)).toBe('512 B');
  expect(formatImageSize(2048)).toBe('2 KB');
  expect(formatImageSize(8 * 1024 * 1024)).toBe('8 MB');
  expect(formatImageSize(7_864_320)).toBe('7.5 MB');
});

it('接受合法图片并生成真实 base64 与预览 URL；同批中部分失败不影响其余图片', async () => {
  const limits = defaultImageLimits();
  const result = await acceptImageFiles([
    fileOf(PNG, '票据.png', 'image/png'),
    fileOf(SVG, '恶意.svg', 'image/svg+xml'),
    fileOf(JPEG, '合同.jpg', 'image/jpeg')
  ], [], limits);
  expect(result.accepted.map((item) => [item.name, item.mediaType])).toEqual([['票据.png', 'image/png'], ['合同.jpg', 'image/jpeg']]);
  expect(result.accepted[0].dataBase64).toBe(btoa(String.fromCharCode(...PNG)));
  expect(result.accepted[0].previewUrl).toMatch(/^blob:preview-/);
  expect(result.rejected).toHaveLength(1);
  expect(result.rejected[0]).toMatchObject({ name: '恶意.svg' });
  expect(result.rejected[0].reason).toContain('不支持 SVG');
});

it('拒绝 SVG、GIF、伪造 MIME、空文件与无法识别的数据', async () => {
  const limits = defaultImageLimits();
  const svgByExt = fileOf(new TextEncoder().encode('hello'), '图标.svg', '');
  const gif = fileOf(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), '动画.gif', 'image/gif');
  const spoof = fileOf(new TextEncoder().encode('not a png'), '伪造.png', 'image/png');
  const empty = fileOf(new Uint8Array(0), '空.png', 'image/png');
  const result = await acceptImageFiles([svgByExt, gif, spoof, empty], [], limits);
  expect(result.accepted).toHaveLength(0);
  expect(result.rejected.map((item) => item.reason).join('\n')).toContain('不支持 SVG');
  expect(result.rejected.map((item) => item.reason).join('\n')).toContain('不支持的格式 image/gif');
  expect(result.rejected.map((item) => item.reason).join('\n')).toContain('无法识别为受支持的图片内容');
  expect(result.rejected.map((item) => item.reason).join('\n')).toContain('文件为空');
});

it('拒绝超过单张 8MB、超过 6 张与超过总大小上限的图片，且已添加数量计入上限', async () => {
  const limits = defaultImageLimits();
  const oversized = new File([new Uint8Array(8 * 1024 * 1024 + 1)], '超大.png', { type: 'image/png' });
  const single = await acceptImageFiles([oversized], [], limits);
  expect(single.accepted).toHaveLength(0);
  expect(single.rejected[0].reason).toContain('单张图片不能超过 8 MB');

  const existing = Array.from({ length: 5 }, (_, index) => pending({ id: `p${index}`, previewUrl: `blob:p${index}` }));
  const sixth = await acceptImageFiles([fileOf(PNG, '6.png', 'image/png'), fileOf(PNG, '7.png', 'image/png')], existing, limits);
  expect(sixth.accepted.map((item) => item.name)).toEqual(['6.png']);
  expect(sixth.rejected[0].reason).toContain('超过了最多 6 张的上限');

  const smallLimits: AiImageLimits = { ...limits, maxImages: 5, maxImageBytes: 20, maxTotalImageBytes: 20 };
  const total = await acceptImageFiles([fileOf(PNG, '1.png', 'image/png'), fileOf(PNG, '2.png', 'image/png')], [pending({ size: 8 })], smallLimits);
  expect(total.accepted).toHaveLength(1);
  expect(total.rejected[0].reason).toContain('总大小将超过');
});

it('模型更严格限制生效：智谱拒绝 WebP 与超过 5MB 的图片，Anthropic 单张上限为 7.5MB', async () => {
  const zhipu = resolveModelImageCapability('zhipu', 'glm-5.3-flash').limits;
  const webpOnZhipu = await acceptImageFiles([fileOf(WEBP, 'a.webp', 'image/webp')], [], zhipu);
  expect(webpOnZhipu.accepted).toHaveLength(0);
  expect(webpOnZhipu.rejected[0].reason).toContain('当前模型不支持 WebP 图片，可用格式：PNG / JPEG');
  const jpegOnZhipu = await acceptImageFiles([fileOf(JPEG, 'a.jpg', 'image/jpeg')], [], zhipu);
  expect(jpegOnZhipu.accepted.map((item) => item.mediaType)).toEqual(['image/jpeg']);
  const bigOnZhipu = new File([new Uint8Array(5 * 1024 * 1024 + 1)], '大.png', { type: 'image/png' });
  const rejectedBig = await acceptImageFiles([bigOnZhipu], [], zhipu);
  expect(rejectedBig.rejected[0].reason).toContain('单张图片不能超过 5 MB');

  const anthropic = resolveModelImageCapability('anthropic', 'claude-sonnet-5-6').limits;
  const issue = describeImageModelIssue([pending({ size: 7_864_321 })], anthropic, ['image/png', 'image/jpeg', 'image/webp']);
  expect(issue).toContain('当前模型单张图片不能超过 7.5 MB');
});

it('切换模型后检查已添加图片的兼容问题：数量、格式、单张与总大小', () => {
  const zhipu = resolveModelImageCapability('zhipu', 'glm-5.3-flash').limits;
  const restrictedTypes = ['image/png', 'image/jpeg'] as const;
  expect(describeImageModelIssue([], zhipu, restrictedTypes)).toBeNull();
  expect(describeImageModelIssue([pending({ size: 10 })], zhipu, restrictedTypes)).toBeNull();
  expect(describeImageModelIssue(Array.from({ length: 7 }, (_, index) => pending({ id: `x${index}` })), defaultImageLimits(), ['image/png', 'image/jpeg', 'image/webp']))
    .toContain('当前模型最多支持 6 张图片');
  expect(describeImageModelIssue([pending({ mediaType: 'image/webp' })], zhipu, restrictedTypes)).toContain('当前模型不支持 WebP 图片');
  expect(describeImageModelIssue([pending({ size: 5 * 1024 * 1024 + 1 })], zhipu, restrictedTypes)).toContain('单张图片不能超过 5 MB');
  expect(describeImageModelIssue([pending({ size: 8 * 1024 * 1024 }), pending({ id: 'b', size: 8 * 1024 * 1024 }), pending({ id: 'c', size: 8 * 1024 * 1024 + 1 })], defaultImageLimits(), ['image/png', 'image/jpeg', 'image/webp']))
    .toContain('单张图片不能超过 8 MB');
  const many = [
    pending({ id: '1', size: 8 * 1024 * 1024 }), pending({ id: '2', size: 8 * 1024 * 1024 }), pending({ id: '3', size: 8 * 1024 * 1024 + 1 })
  ];
  expect(describeImageModelIssue(many, { ...defaultImageLimits(), maxImageBytes: 9 * 1024 * 1024 }, ['image/png', 'image/jpeg', 'image/webp']))
    .toContain('总大小不能超过 24 MB');
});

it('剪贴板只提取图片文件并支持 dataTransfer.files 与 items 两种来源', () => {
  const image = fileOf(PNG, '粘贴.png', 'image/png');
  const text = fileOf(new TextEncoder().encode('hello'), '说明.txt', 'text/plain');
  const fromFiles = extractClipboardImageFiles({ files: [image, text], items: [] } as unknown as DataTransfer);
  expect(fromFiles.map((item) => item.name)).toEqual(['粘贴.png']);
  const fromItems = extractClipboardImageFiles({
    files: [],
    items: [
      { kind: 'file', getAsFile: () => image },
      { kind: 'string', getAsFile: () => null },
      { kind: 'file', getAsFile: () => text }
    ]
  } as unknown as DataTransfer);
  expect(fromItems.map((item) => item.name)).toEqual(['粘贴.png']);
  expect(extractClipboardImageFiles(null)).toEqual([]);
});
