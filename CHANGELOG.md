# Changelog

## [1.0.0] - 2026-12-04

### Added
- SiliconFlow provider：`/login siliconflow` 管理 API key（auth.json / SILICONFLOW_API_KEY）
- 官网模型目录同步（上下文、价格、视觉/思考能力），离线缓存 + `/v1/models` 兜底
- `EXCLUDE`/`INCLUDE` 黑白名单控制 `/model` 里的模型数量
- 保守 compat：不发 `store`/`reasoning_effort`，max_tokens 字段