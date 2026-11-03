/**
 * Windows 自带语音识别：System.Speech 的听写语法，离线可用、零依赖。
 *
 * 只在服务商那条路走不通时兜底 —— 它的识别质量一般（系统听写引擎），
 * 但总比没有强：用户说的话一个字也丢不了。
 *
 * 音频走环境变量，不拼进命令行；识别脚本是纯 ASCII（PowerShell 5.1 按 ANSI 读命令）。
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = [
  'Add-Type -AssemblyName System.Speech',
  '$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine',
  // 没有匹配的识别包时，引擎的 Culture 是空的 —— 后面 Recognize 会报一句听不懂的错。
  'if ([string]::IsNullOrEmpty($engine.Culture.Name)) { [Console]::Error.WriteLine("NO_RECOGNIZER"); exit 3 }',
  '$engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))',
  '$engine.SetInputToWaveFile($env:TI_AGENT_VOICE_WAV)',
  '$text = ""',
  'while ($true) { $result = $engine.Recognize(); if ($null -eq $result) { break }; $text = $result.Text }',
  '$engine.Dispose()',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Write-Output $text',
].join('; ');

export interface WindowsRecognition {
  text: string;
  /** 失败原因（成功时为空）。 */
  error?: string;
}

/** 识别一段 16 kHz 单声道 WAV。识别不了就如实说原因，不假装成功。 */
export async function windowsRecognize(audio: ArrayBuffer): Promise<WindowsRecognition> {
  const dir = mkdtempSync(join(tmpdir(), 'ti-agent-voice-'));
  const file = join(dir, 'voice.wav');
  try {
    writeFileSync(file, Buffer.from(audio));
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
        {
          env: { ...process.env, TI_AGENT_VOICE_WAV: file },
          timeout: 60_000,
          windowsHide: true,
          encoding: 'utf8',
          maxBuffer: 1024 * 1024,
        },
        (error, out, stderr) => {
          if (error) reject(new Error(stderr?.trim() || error.message));
          else resolve(out);
        },
      );
    });
    return { text: stdout.trim() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      text: '',
      error: message.includes('NO_RECOGNIZER')
        ? '这台机器的 Windows 自带语音识别用不了（没有匹配的识别包，装一个中文语音包，或改用支持转写的服务商）'
        : message,
    };
  } finally {
    // 录音是临时文件：用完即删（留在磁盘上就是一份谁都能翻的录音）。
    rmSync(dir, { recursive: true, force: true });
  }
}
