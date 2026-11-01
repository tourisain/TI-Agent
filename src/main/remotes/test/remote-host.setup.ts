// 真机远程套件的前置检查：没有 TI_AGENT_REMOTE_HOST 就直接失败，
// 避免「整批用例被跳过」被当成通过。
export default function setup(): void {
  if (!process.env.TI_AGENT_REMOTE_HOST) {
    throw new Error(
      '真机远程套件需要 TI_AGENT_REMOTE_HOST（例如 root@1.2.3.4），可选 TI_AGENT_REMOTE_KEY 指定私钥',
    );
  }
}
