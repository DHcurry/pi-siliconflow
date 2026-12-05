/**
 * SiliconFlow（硅基流动）provider —— 把硅基流动的 API key 管理接入 Pi 的 /login。
 *
 * 用法：
 *   /login siliconflow                     输入并保存 API key（写入 ~/.pi/agent/auth.json）
 *   /logout siliconflow                    删除已保存的 key
 *   pi auth login siliconflow --api-key    CLI 等价入口
 *   pi auth check --provider siliconflow   检查是否就绪
 *   export SILICONFLOW_API_KEY=sk-...      环境变量方式（已保存的 key 优先于环境变量）
 *
 * 模型目录：打开 /model、/login 之后会自动刷新。数据来自硅基流动官网目录接口
 * （含上下文长度、¥ 价格、视觉/思考能力、工具调用），成功后缓存到 models-store.json
 * 供离线启动使用；官网目录不可用时退回官方 /v1/models?sub_type=chat（仅模型 id）。
 *
 * 目录更新：
 *   - 每次 session_start（启动、新会话、/reload 等）后台强制刷新一次目录，
 *     确保 /model 里永远是最新价格与上新；离线则自动回退缓存，不影响使用。
 *   - /sf-models-refresh 手动强制刷新，完成后提醒结果。
 *
 *
 * 目录瘦身（控制 /model 里 siliconflow 的条数，见下面 INCLUDE / EXCLUDE）：
 *   1. 自动去掉与免费版同款的 `Pro/` 变体（同 targetModelName）
 *   2. EXCLUDE 黑名单：专用模型（OCR/字幕）+ 已被替代的老模型
 *   3. INCLUDE 白名单（可选）：填了就只保留匹配的模型，适合 "我常用就这几个"
 * 匹配规则是 glob（`*` 任意字符），对象是模型 id，也匹配显示名。
 * 另外 pi 原生的 settings.json `enabledModels` / `/scoped-models` 可以跨 provider 做白名单，
 * /model 里按 Tab 在 all/scoped 之间切换，Ctrl+P 只在 scope 内循环。
 *
 * 说明：
 *   - 价格按 ¥/M tokens 抓取，按 CNY_PER_USD 折算成 pi 记账用的 $/M（近似值）。
 *     目录标价不保证反映账户实际计费；已核实的价格可用文件里的 PRICE_OVERRIDES 钉死。
 *   - compat 保守设置：不发 store / reasoning_effort，max_tokens 用 max_tokens 字段，
 *     保证对所有 OpenAI 兼容后端都可接受；单个模型需要更大输出时用 models.json 的
 *     modelOverrides.maxTokens 覆盖。
 */
import {
  createProvider,
  envApiKeyAuth,
  openAICompletionsApi,
  type Model,
  type RefreshModelsContext,
} from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const PROVIDER_ID = "siliconflow";
const PROVIDER_NAME = "SiliconFlow";
const BASE_URL = "https://api.siliconflow.cn/v1";
const WEBSITE_CATALOG_URL = "https://www.siliconflow.cn/api/models";
const API_CATALOG_URL = `${BASE_URL}/models?sub_type=chat`;
const ENV_API_KEY = "SILICONFLOW_API_KEY";

/** 官网目录价格单位是 ¥/M tokens；pi 的 cost 单位是 $/M tokens。 */
const CNY_PER_USD = 7.2;

/**
 * 价格覆盖表（modelName → 真实单价 ¥/M tokens，input/output）。
 * 官网目录接口对个别模型的标价不可靠：例 zai-org/GLM-5.3-Flash 目录标 ¥0，
 * 但账户实际按量计费。在填真实价格后，这里生效的价会盖过目录标价。
 * 留空（默认）表示完全信任目录标价。
 */
const PRICE_OVERRIDES: Record<string, { input: number; output: number }> = {
  // zai-org/GLM-5.3-Flash：目录接口标 ¥0，但账户按量计费。
  // 2026-12-05 反推：¥ 10.3876 / 36,192,536 tokens ≈ ¥0.287/M（账单实际扣费口径）。
  "zai-org/GLM-5.3-Flash": { input: 0.287, output: 0.287 },
};
/** 官网缺 contextLen 时的保守兜底（宁可早压缩，也不要超长请求）。 */
const DEFAULT_CONTEXT_WINDOW = 32_768;
/** 统一的最大输出 tokens；个别模型更小时可在 models.json 里覆盖。 */
const DEFAULT_MAX_TOKENS = 8_192;

/**
 * 白名单：留空 = 不限。填了就只保留匹配的模型，例如：
 *   ["deepseek-ai/DeepSeek-V4*", "zai-org/GLM-5*", "moonshotai/*"]
 * 这是把 /model 从几十条压到几条的最直接办法。
 */
const INCLUDE: string[] = [];

/**
 * 黑名单：在白名单之后生效。默认去掉两类：
 *   1. 非对话用途（OCR / 图生文标注）
 *   2. 已被同目录新模型完全替代的老/弱模型（Qwen2.5、GLM-4-0414、MT-7B 等）
 * 想保留就把对应行删掉；`Pro/` 与免费版同款的重复项由代码自动去重，不在这里。
 */
const EXCLUDE: string[] = [
  // 专用模型：不是拿来对话/写代码的
  "deepseek-ai/DeepSeek-OCR",
  "PaddlePaddle/*",
  "*/*-Captioner",
  // 老/弱模型：同目录已有更强的替代（Qwen3.x、GLM-5.x、DeepSeek-V3.2+）
  "Qwen/Qwen2.5-*",
  "THUDM/GLM-4-*",
  "tencent/Hunyuan-MT-7B",
  "deepseek-ai/DeepSeek-R1-0528-Qwen3-8B",
];

type SiliconFlowModel = Model<"openai-completions">;

interface CatalogPricing {
  price?: string;
  specification?: string;
}

interface CatalogEntry {
  modelName?: string;
  DisplayName?: string;
  subType?: string;
  status?: string;
  vlm?: boolean;
  contextLen?: number;
  tags?: string[];
  pricing?: CatalogPricing[];
}

interface CatalogPayload {
  models?: CatalogEntry[];
}

interface ApiModelsPayload {
  data?: Array<{ id?: string }>;
}

/** 所有模型共用的保守兼容设置（provider id / baseUrl 不触发任何内置特判）。 */
const COMPAT = {
  supportsStore: false,
  maxTokensField: "max_tokens",
  supportsReasoningEffort: false,
} as const;

function pricePerMillion(entry: CatalogEntry, specification: "prompt" | "completion"): number {
  const raw = entry.pricing?.find((entry_) => entry_.specification === specification)?.price;
  const cny = Number(raw);
  return Number.isFinite(cny) && cny > 0 ? cny / CNY_PER_USD : 0;
}

function looksReasoning(id: string, tags: readonly string[]): boolean {
  if (tags.includes("推理模型")) return true;
  return /(?:^|[-/_])(?:r1|z1|thinking)(?:[-/_]|$)/i.test(id);
}

function looksVision(entry: CatalogEntry): boolean {
  return entry.vlm === true || (entry.tags ?? []).includes("视觉");
}

function modelFields(id: string) {
  return {
    id,
    api: "openai-completions",
    provider: PROVIDER_ID,
    baseUrl: BASE_URL,
    compat: COMPAT,
    maxTokens: DEFAULT_MAX_TOKENS,
  };
}

/** 官网目录条目 → chat model（元数据完整）。 */
function modelFromEntry(entry: CatalogEntry, id: string): SiliconFlowModel {
  const tags = entry.tags ?? [];
  const override = PRICE_OVERRIDES[id];
  return {
    ...modelFields(id),
    name: entry.DisplayName?.trim() || id,
    reasoning: looksReasoning(id, tags),
    input: looksVision(entry) ? ["text", "image"] : ["text"],
    cost: {
      // 覆盖表优先：没有填才用官网目录标价。
      input: override ? override.input / CNY_PER_USD : pricePerMillion(entry, "prompt"),
      output: override ? override.output / CNY_PER_USD : pricePerMillion(entry, "completion"),
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow:
      typeof entry.contextLen === "number" && entry.contextLen > 0
        ? entry.contextLen
        : DEFAULT_CONTEXT_WINDOW,
  };
}

/** 官方 /v1/models 条目 → chat model（只有 id，元数据用保守默认值）。 */
function modelFromApiId(id: string): SiliconFlowModel {
  return {
    ...modelFields(id),
    name: id.split("/").pop() || id,
    reasoning: looksReasoning(id, []),
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: DEFAULT_CONTEXT_WINDOW,
  };
}

/** 首选：官网目录（无需 key，带价格/上下文/能力元数据）。 */
async function fetchWebsiteCatalog(context: RefreshModelsContext): Promise<SiliconFlowModel[]> {
  const response = await fetch(WEBSITE_CATALOG_URL, {
    headers: { accept: "application/json" },
    signal: context.signal,
  });
  if (!response.ok) {
    throw new Error(`SiliconFlow catalog: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as CatalogPayload;
  const seen = new Set<string>();
  const models: SiliconFlowModel[] = [];
  for (const entry of payload.models ?? []) {
    const id = entry.modelName?.trim();
    if (!id || entry.subType !== "chat" || entry.status !== "normal" || seen.has(id)) continue;
    seen.add(id);
    models.push(modelFromEntry(entry, id));
  }
  if (models.length === 0) {
    throw new Error("SiliconFlow catalog returned no chat models");
  }
  return models;
}

/** 兜底：官方 /v1/models（需要已保存的 key 或环境变量），只拿到模型 id。 */
async function fetchApiCatalog(context: RefreshModelsContext): Promise<SiliconFlowModel[]> {
  const stored = context.credential?.type === "api_key" ? context.credential.key : undefined;
  const apiKey = stored ?? process.env[ENV_API_KEY];
  if (!apiKey) {
    throw new Error("SiliconFlow API key is not configured");
  }
  const response = await fetch(API_CATALOG_URL, {
    headers: { accept: "application/json", authorization: `Bearer ${apiKey}` },
    signal: context.signal,
  });
  if (!response.ok) {
    throw new Error(`SiliconFlow /v1/models: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as ApiModelsPayload;
  const seen = new Set<string>();
  const models: SiliconFlowModel[] = [];
  for (const item of payload.data ?? []) {
    const id = item.id?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push(modelFromApiId(id));
  }
  if (models.length === 0) {
    throw new Error("SiliconFlow /v1/models returned no chat models");
  }
  return models;
}

/** glob 匹配：`*` 匹配任意字符，其余按字面量（忽略大小写）。 */
function globMatches(pattern: string, value: string): boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${source}$`, "i").test(value);
}

/** 目录瘦身：去 Pro 重复 → INCLUDE 白名单 → EXCLUDE 黑名单。 */
function applyModelPolicy(models: SiliconFlowModel[]): SiliconFlowModel[] {
  const ids = new Set(models.map((model) => model.id));
  let kept = models.filter((model) => {
    // `Pro/xxx` 与免费版 `xxx` 同时存在时只留免费版（Pro 是同模型的付费加速部署）。
    if (model.id.startsWith("Pro/") && ids.has(model.id.slice("Pro/".length))) return false;
    return true;
  });
  const matches = (model: SiliconFlowModel, pattern: string) =>
    globMatches(pattern, model.id) || globMatches(pattern, model.name);
  if (INCLUDE.length > 0) kept = kept.filter((model) => INCLUDE.some((pattern) => matches(model, pattern)));
  if (EXCLUDE.length > 0) kept = kept.filter((model) => !EXCLUDE.some((pattern) => matches(model, pattern)));
  return kept;
}

/**
 * 两个来源都失败时抛错：createProvider 只在成功时 publish，
 * 这样上次的目录（含离线缓存）会原地保留，而不是被空列表覆盖。
 */
async function refreshCatalog(context: RefreshModelsContext): Promise<SiliconFlowModel[]> {
  if (!context.allowNetwork) return [];
  let models: SiliconFlowModel[];
  try {
    models = await fetchWebsiteCatalog(context);
  } catch (catalogError) {
    try {
      models = await fetchApiCatalog(context);
    } catch {
      throw catalogError;
    }
  }
  const kept = applyModelPolicy(models);
  // 过滤规则把所有模型都排除了是配置错误，不要把空目录写进缓存。
  if (kept.length === 0) {
    throw new Error("SiliconFlow model policy (INCLUDE/EXCLUDE) filtered out every model");
  }
  return kept;
}

export default function (pi: ExtensionAPI) {
  pi.registerProvider(
    createProvider({
      id: PROVIDER_ID,
      name: PROVIDER_NAME,
      baseUrl: BASE_URL,
      // 出现在 /login 与 pi auth login 里的 API-key 流程；key 存进 auth.json。
      auth: {
        apiKey: envApiKeyAuth(`${PROVIDER_NAME} API key`, [ENV_API_KEY]),
      },
      models: [],
      api: openAICompletionsApi(),
      fetchModels: refreshCatalog,
    }),
  );

  // 每次会话启动（startup / reload / new / resume / fork）后台强制刷新目录，
  // 价格与上新变动及时反映到 /model；失败时保留缓存，不影响启动。
  pi.on("session_start", (_event, ctx) => {
    if (!ctx.modelRegistry.getProvider(PROVIDER_ID)) return;
    void ctx.modelRegistry
      .refresh({ force: true, providers: [PROVIDER_ID] })
      .catch(() => {
        // 网络问题等：保留 models-store.json 的缓存目录即可。
      });
  });

  // 手动强制刷新。
  pi.registerCommand("sf-models-refresh", {
    description: "强制刷新硅基流动模型目录（价格/上新）",
    handler: async (_args, ctx) => {
      try {
        const result = await ctx.modelRegistry.refresh({
          force: true,
          providers: [PROVIDER_ID],
        });
        const error = [...result.errors.entries()][0];
        if (error) {
          ctx.ui.notify(
            `硅基流动目录刷新失败（保留缓存）：${error[1].message}`,
            "error",
          );
        } else if (result.aborted) {
          ctx.ui.notify("硅基流动目录刷新超时，保留缓存", "warning");
        } else {
          const count = ctx.modelRegistry.getModelsOfType("chat", PROVIDER_ID).length;
          ctx.ui.notify(`硅基流动目录已刷新：${count} 个 chat 模型`, "info");
        }
      } catch (error_) {
        ctx.ui.notify(
          `硅基流动目录刷新失败（保留缓存）：${
            error_ instanceof Error ? error_.message : String(error_)
          }`,
          "error",
        );
      }
    },
  });
}
