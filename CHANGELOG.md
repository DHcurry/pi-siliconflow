# Changelog

## [1.1.0] - 2026-12-05

### Added
- Every `session_start` (startup / reload / new session) now force-refreshes the SiliconFlow model catalog in the background, so `/model` always shows current prices and new releases; failures keep the cached catalog.
- `/sf-models-refresh` command to manually force-refresh on demand, with a notification on success (model count) or failure (cache kept).

## [1.0.0] - 2026-12-04

### Added
- SiliconFlow provider: `/login siliconflow` manages the API key (auth.json / SILICONFLOW_API_KEY)
- Website model catalog sync (context, price, vision/reasoning), offline cache + `/v1/models` fallback
- `EXCLUDE`/`INCLUDE` allow/deny lists to control the number of models in `/model`
- Conservative compat: no `store`/`reasoning_effort`, `max_tokens` field
