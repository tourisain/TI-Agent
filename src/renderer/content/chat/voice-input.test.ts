// 语音输入的 WAV 编码：头部对不对、重采样对不对。
import { describe, expect, it } from 'vitest';
import { encodeWav } from './voice-input';

function readAscii(view: DataView, offset: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1)
    text += String.fromCharCode(view.getUint8(offset + index));
  return text;
}

describe('WAV 编码', () => {
  it('头部是标准的 16 kHz 单声道 16 位 PCM', () => {
    const wav = encodeWav(new Float32Array(1600), 16000);
    const view = new DataView(wav);
    expect(readAscii(view, 0, 4)).toBe('RIFF');
    expect(readAscii(view, 8, 4)).toBe('WAVE');
    expect(readAscii(view, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16); // fmt 块长度
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // 单声道
    expect(view.getUint32(24, true)).toBe(16000); // 采样率
    expect(view.getUint32(28, true)).toBe(32000); // 字节率
    expect(view.getUint16(32, true)).toBe(2); // 块对齐
    expect(view.getUint16(34, true)).toBe(16); // 位深
    expect(readAscii(view, 36, 4)).toBe('data');
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8);
    expect(view.getUint32(40, true)).toBe(wav.byteLength - 44);
  });

  it('重采样到 16 kHz', () => {
    // 48 kHz 的采样重采样后只剩三分之一。
    const wav = encodeWav(new Float32Array(4800), 48000);
    expect(wav.byteLength).toBe(44 + 1600 * 2);
  });

  it('幅度映射到 16 位有符号', () => {
    const samples = new Float32Array([0, 1, -1]);
    const view = new DataView(encodeWav(samples, 16000));
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(32767);
    expect(view.getInt16(48, true)).toBe(-32767);
  });
});
