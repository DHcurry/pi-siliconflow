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

## [1.2.0] - 2026-12-05

### Added
- `PRICE_OVERRIDES` map: pins verified real prices over the (unreliable) public catalog. GLM-5.3-Flash is billed in practice while the catalog shows ¥0 — override its price here once known.

## [1.2.1] - 2026-12-05

### Fixed
- `GLM-5.3-Flash` was marked "free" (catalog ¥0) but is actually billed (~¥0.287/M blended, derived from real account billing). `PRICE_OVERRIDES` now pins its real price; status bar and `/models` show the real price.
