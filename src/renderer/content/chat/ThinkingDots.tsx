/**
 * 思考中的等待指示：三点错峰呼吸。
 *
 * 纯 CSS（Tailwind 的 animate-pulse + animation-delay），不占主线程、不需要 rAF，
 * 也不画 canvas —— 流式期本来就在忙，动效越轻越稳。
 * 系统要求「减少动态效果」时静止（motion-reduce:animate-none）。
 */
export function ThinkingDots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-1 align-middle">
      {[0, 1, 2].map((index) => (
        <span
          className="size-1 rounded-full bg-ink-3 motion-reduce:animate-none animate-pulse"
          key={index}
          style={{ animationDelay: `${index * 160}ms` }}
        />
      ))}
    </span>
  );
}
