/**
 * 朗读：把一句话念出来。
 *
 * 用系统自带的 TTS，不引第三方引擎 —— Windows 是 PowerShell 的 System.Speech，
 * macOS 是 `say`，Linux 是 spd-say（装了才有，没装就安静跳过）。
 *
 * 文本不拼进命令行：走子进程的环境变量，模型说什么都不会变成一条命令。
 */
import { spawn } from 'node:child_process';

/** 念之前先去掉念不出来的部分：代码块、链接、图片。 */
export function speakableText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 念出来。系统没有 TTS、或者念失败，都安静跳过 —— 朗读是附加的，不该把流程带崩。 */
export function speak(text: string): void {
  const line = speakableText(text);
  if (!line) return;
  if (process.platform === 'win32') {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        // 文本走环境变量，不拼进命令行。
        'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Speak($env:TI_AGENT_TTS)',
      ],
      { env: { ...process.env, TI_AGENT_TTS: line }, windowsHide: true, detached: false },
    );
    child.on('error', () => {});
    child.unref();
    return;
  }
  const command = process.platform === 'darwin' ? 'say' : 'spd-say';
  const child = spawn(command, [line], { stdio: 'ignore', detached: false });
  child.on('error', () => {});
  child.unref();
}
