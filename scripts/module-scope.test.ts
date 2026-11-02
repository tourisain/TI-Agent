// 模块级 t() 的作用域判定：导入时求值的要抓，渲染时求值的放过。
import { describe, expect, it } from 'vitest';
import { moduleLevelTCalls } from './module-scope';

describe('模块级 t()', () => {
  it('抓出模块常量里的 t()', () => {
    expect(moduleLevelTCalls(`const x = { a: t('k', '中') };`)).toEqual([1]);
    expect(moduleLevelTCalls(`const x = [t('k', '中')];`)).toEqual([1]);
    expect(moduleLevelTCalls(`const x = t('k', '中');`)).toEqual([1]);
  });

  it('放过惰性求值与取值器', () => {
    expect(moduleLevelTCalls(`const x = () => ({ a: t('k', '中') });`)).toEqual([]);
    expect(moduleLevelTCalls(`const x = () => t('k', '中');`)).toEqual([]);
    expect(moduleLevelTCalls(`export const e = { get a() { return t('k', '中'); } };`)).toEqual([]);
  });

  it('放过函数与类里的 t()', () => {
    expect(moduleLevelTCalls(`function f() { return t('k', '中'); }`)).toEqual([]);
    expect(moduleLevelTCalls(`export class A { m() { return t('k', '中'); } }`)).toEqual([]);
  });

  it('多行签名里的类型标注不该被当成函数体', () => {
    expect(
      moduleLevelTCalls(`export function f(
  input: { a: number },
  options: { b: boolean },
): string {
  return t('k', '中');
}`),
    ).toEqual([]);
  });

  it('注释与字符串里的不算调用点', () => {
    expect(moduleLevelTCalls(`// t('k', '中')\nconst x = 1;`)).toEqual([]);
    expect(moduleLevelTCalls(`/* t('k', '中') */\nconst x = 1;`)).toEqual([]);
    expect(moduleLevelTCalls(`const s = "t('k', '中')";`)).toEqual([]);
  });

  it('别的 t 不算：DateTimeFormat( 与方法调用', () => {
    expect(moduleLevelTCalls(`const f = new Intl.DateTimeFormat('zh-CN', {});`)).toEqual([]);
    expect(moduleLevelTCalls(`const v = useI18n().t('k', '中');`)).toEqual([]);
    expect(moduleLevelTCalls(`export function t(key: string) { return key; }`)).toEqual([]);
  });

  it('模块顶层的 JSX 会在导入时求值', () => {
    expect(moduleLevelTCalls(`createRoot(el).render(<X title={t('k', '中')} />);`)).toEqual([1]);
  });
});
