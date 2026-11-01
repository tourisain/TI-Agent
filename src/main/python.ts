/**
 * 内置 Python 运行时：装好后 python 直接可用 —— 终端与 Agent 的 bash 走同一条 PATH。
 * 解释器本体与文档组件共用同一份，不装第二套。
 */
import { dirname } from 'node:path';
import type { PythonRuntimeView } from '../shared/capabilities';
import { documentPython, PYTHON_VERSION, pythonRuntimeReady } from './documents/runtime';

/** 内置 Python 运行时的对外状态。 */
export function pythonRuntimeView(): PythonRuntimeView {
  const ready = pythonRuntimeReady();
  return { ready, version: PYTHON_VERSION, path: ready ? documentPython() : '' };
}

/**
 * 把内置 Python 放进 PATH，并给出绝对路径；没装好返回 null。
 *
 * 绝对路径同时写进 TI_AGENT_PYTHON：会话里用它最稳，PATH 被别的工具改过也不影响。
 */
export function applyPythonEnvironment(): string | null {
  if (!pythonRuntimeReady()) return null;
  const python = documentPython();
  const separator = process.platform === 'win32' ? ';' : ':';
  const paths = (process.env.PATH ?? '').split(separator);
  const directory = dirname(python);
  if (!paths.includes(directory))
    process.env.PATH = `${directory}${separator}${process.env.PATH ?? ''}`;
  process.env.TI_AGENT_PYTHON = python;
  return python;
}
