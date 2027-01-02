import { describe, expect, it } from 'vitest';
import { validateRequestImages, decodeStrictBase64, sniffImageMediaType } from './image-input-validator';
import type { AiImageInput } from '../../shared/ai';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 8]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>', 'utf8');

function image(bytes: Buffer, mediaType: AiImageInput['mediaType']): AiImageInput {
  return { mediaType, dataBase64: bytes.toString('base64') };
}

describe('主进程图片输入校验', () => {
  it('识别真实魔数并严格校验 base64（拒绝非法字符与不一致重编码）', () => {
    expect(sniffImageMediaType(PNG)).toBe('image/png');
    expect(sniffImageMediaType(JPEG)).toBe('image/jpeg');
    expect(sniffImageMediaType(WEBP)).toBe('image/webp');
    expect(sniffImageMediaType(SVG)).toBeNull();
    expect(decodeStrictBase64(PNG.toString('base64'))?.equals(PNG)).toBe(true);
    expect(decodeStrictBase64('not-base64!')).toBeNull();
    expect(decodeStrictBase64('AAAA')).toEqual(Buffer.from([0, 0, 0]));
    expect(decodeStrictBase64('AB==')).toBeNull();
  });

  it('接受 PNG / JPEG / WebP 并返回真实类型与字节数', () => {
    const validated = validateRequestImages('deepseek', 'deepseek-flash', [
      image(PNG, 'image/png'),
      image(JPEG, 'image/jpeg'),
      image(WEBP, 'image/webp')
    ]);
    expect(validated).toEqual([
      { mediaType: 'image/png', byteLength: PNG.length },
      { mediaType: 'image/jpeg', byteLength: JPEG.length },
      { mediaType: 'image/webp', byteLength: WEBP.length }
    ]);
    expect(validateRequestImages('deepseek', 'deepseek-flash', [])).toEqual([]);
  });

  it('拒绝未核实/不支持图片的模型，即使渲染进程绕过界面直接提交合法图片', () => {
    expect(() => validateRequestImages('deepseek', 'deepseek-v4-pro', [image(PNG, 'image/png')]))
      .toThrow('当前模型尚未核实支持图片输入');
    expect(() => validateRequestImages('deepseek', 'custom-unknown', [image(PNG, 'image/png')]))
      .toThrow('当前模型尚未核实支持图片输入');
  });

  it('拒绝 SVG、伪造 MIME、损坏数据与未知类型', () => {
    expect(() => validateRequestImages('deepseek', 'deepseek-flash', [image(SVG, 'image/png')]))
      .toThrow('不支持 SVG 图片');
    expect(() => validateRequestImages('deepseek', 'deepseek-flash', [image(PNG, 'image/jpeg')]))
      .toThrow('图片声明的格式与真实内容不一致');
    expect(() => validateRequestImages('deepseek', 'deepseek-flash', [{ mediaType: 'image/png', dataBase64: '***' }]))
      .toThrow('图片数据无效');
    expect(() => validateRequestImages('deepseek', 'deepseek-flash', [image(Buffer.from('GIF89a'), 'image/png')]))
      .toThrow('图片内容无法识别或不受支持');
  });

  it('按模型与本地更严格限制拒绝数量、格式与单张大小', () => {
    const png = image(PNG, 'image/png');
    expect(() => validateRequestImages('deepseek', 'deepseek-flash', Array.from({ length: 7 }, () => png)))
      .toThrow('一次最多发送 6 张图片');
    expect(() => validateRequestImages('zhipu', 'glm-5.3-flash', [image(WEBP, 'image/webp')]))
      .toThrow('当前模型不支持 WebP 图片，请使用 PNG / JPEG');
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect(() => validateRequestImages('zhipu', 'glm-5.3-flash', [image(big, 'image/png')]))
      .toThrow('单张图片不能超过 5 MB');
  });

  it('拒绝超过总计上限的组合（逐张累计）', () => {
    const eight = Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024 - PNG.length)]);
    const payload = { mediaType: 'image/png' as const, dataBase64: eight.toString('base64') };
    expect(() => validateRequestImages('deepseek', 'deepseek-flash', [payload, payload, payload, payload]))
      .toThrow('图片总大小不能超过 24 MB');
  });
});
