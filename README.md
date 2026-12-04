# pi-siliconflow

Pi 扩展：硅基流动（SiliconFlow）provider —— 把 API key 管理接入 pi 的 login 体，并动态同步模型目录。

## 安装

```bash
pi install npm:pi-siliconflow
```

然后 `/reload`（或重启 pi），`/login siliconflow` 保存 API key。

## 登录 / 登出

```bash
/login siliconflow        # 保存 API key 到 ~/.pi/agent/auth.json
/logout siliconflow       # 删除已保存的 key
pi auth login siliconflow --api-key   # CLI 入口（交互终端）
pi auth check --provider siliconflow  # 检查是否就绪
```

也支持环境变量 `SILICONFLOW_API_KEY`（已保存的 key 优先）。

## 模型目录

- 官网目录接口（无需 key）：上下文长度、¥ 价格折算成 $、视觉/思考能力，共 50+ 个 chat 模型
- 启动、打开 `/model`、`/login` 之后自动刷新；缓存到 `models-store.json`，离线可用
- 官网目录不可用时退回官方 `/v1/models?sub_type=chat`；都失败时保留上次目录
- `EXCLUDE` 黑名单 + `INCLUDE` 白名单（glob，`*` 通配，匹配 id 或显示名）

## 目录瘦身

编辑 `extensions/siliconflow.ts` 顶部：

```ts
const EXCLUDE: string[] = ["deepseek-ai/DeepSeek-OCR", "PaddlePaddle/*", "Qwen/Qwen2.5-*", ...];
const INCLUDE: string[] = [];  // 例: ["deepseek-ai/*"] 只留 7 个
```

改完 `/reload`，下次联网刷新按新规则重建。

## License

MIT