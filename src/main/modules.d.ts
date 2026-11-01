declare module '*?raw' {
  const content: string;
  export default content;
}

/** Vite 的构建期内联目录：整个技能目录随包分发。 */
interface ImportMeta {
  glob: (
    pattern: string,
    options?: { query?: string; import?: string; eager?: boolean },
  ) => Record<string, string>;
}
