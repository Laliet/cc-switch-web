// 供应商配置处理工具函数

import type { TemplateValueConfig } from "../config/claudeProviderPresets";
import { normalizeQuotes } from "@/utils/textNormalization";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";

/**
 * Keys that can be abused for prototype pollution when performing recursive
 * reads/writes into plain objects (e.g. `target["__proto__"]` resolves to
 * `Object.prototype` via the legacy accessor).
 *
 * Security note: these keys MUST be skipped at every recursion level in deep
 * operations that consume untrusted input (JSON snippets / user-provided config).
 */
export const DANGEROUS_KEYS = [
  "__proto__",
  "constructor",
  "prototype",
] as const;

/**
 * Returns true if `key` is a known prototype pollution gadget key.
 */
export const isDangerousKey = (key: string): boolean => {
  return (DANGEROUS_KEYS as readonly string[]).includes(key);
};

const isPlainObject = (value: unknown): value is Record<string, any> => {
  return Object.prototype.toString.call(value) === "[object Object]";
};

/**
 * Deep merge helper used for provider config snippets.
 *
 * Security fix: skip prototype pollution gadget keys (`__proto__`, `constructor`,
 * `prototype`) at every recursion level so that merges cannot write into
 * `Object.prototype` (or otherwise alter object prototypes).
 */
const deepMerge = (
  target: Record<string, any>,
  source: Record<string, any>,
): Record<string, any> => {
  Object.entries(source).forEach(([key, value]) => {
    if (isDangerousKey(key)) return;

    if (isPlainObject(value)) {
      if (!isPlainObject(target[key])) {
        target[key] = {};
      }
      deepMerge(target[key], value);
    } else {
      // 直接覆盖非对象字段（数组/基础类型）
      target[key] = value;
    }
  });
  return target;
};

/**
 * Deep remove helper used for provider config snippets.
 *
 * Security fix: skip prototype pollution gadget keys (`__proto__`, `constructor`,
 * `prototype`) at every recursion level. This prevents walking into inherited
 * properties via the prototype chain and avoids mutating `Object.prototype`.
 */
const deepRemove = (
  target: Record<string, any>,
  source: Record<string, any>,
) => {
  Object.entries(source).forEach(([key, value]) => {
    if (isDangerousKey(key)) return;
    if (!Object.prototype.hasOwnProperty.call(target, key)) return;

    if (isPlainObject(value) && isPlainObject(target[key])) {
      // 只移除完全匹配的嵌套属性
      deepRemove(target[key], value);
      if (Object.keys(target[key]).length === 0) {
        delete target[key];
      }
    } else if (isSubset(target[key], value)) {
      // 只有当值完全匹配时才删除
      delete target[key];
    }
  });
};

const isSubset = (target: any, source: any): boolean => {
  if (isPlainObject(source)) {
    if (!isPlainObject(target)) return false;
    return Object.entries(source).every(([key, value]) =>
      isSubset(target[key], value),
    );
  }

  if (Array.isArray(source)) {
    if (!Array.isArray(target) || target.length !== source.length) return false;
    return source.every((item, index) => isSubset(target[index], item));
  }

  return target === source;
};

// 深拷贝函数
const deepClone = <T>(obj: T): T => {
  if (obj === null || typeof obj !== "object") return obj;
  if (obj instanceof Date) return new Date(obj.getTime()) as T;
  if (obj instanceof Array) return obj.map((item) => deepClone(item)) as T;
  if (obj instanceof Object) {
    const clonedObj = {} as T;
    for (const key of Object.keys(obj as any)) {
      if (isDangerousKey(key)) continue;
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        (clonedObj as any)[key] = deepClone((obj as any)[key]);
      }
    }
    return clonedObj;
  }
  return obj;
};

export interface UpdateCommonConfigResult {
  updatedConfig: string;
  error?: string;
}

// 验证JSON配置格式
export const validateJsonConfig = (
  value: string,
  fieldName: string = "配置",
): string => {
  if (!value.trim()) {
    return "";
  }
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return `${fieldName}必须是 JSON 对象`;
    }
    return "";
  } catch {
    return `${fieldName}JSON格式错误，请检查语法`;
  }
};

// 将通用配置片段写入/移除 settingsConfig
export const updateCommonConfigSnippet = (
  jsonString: string,
  snippetString: string,
  enabled: boolean,
): UpdateCommonConfigResult => {
  let config: Record<string, any>;
  try {
    config = jsonString ? JSON.parse(jsonString) : {};
  } catch (err) {
    return {
      updatedConfig: jsonString,
      error: "配置 JSON 解析失败，无法写入通用配置",
    };
  }

  if (!snippetString.trim()) {
    return {
      updatedConfig: JSON.stringify(config, null, 2),
    };
  }

  // 使用统一的验证函数
  const snippetError = validateJsonConfig(snippetString, "通用配置片段");
  if (snippetError) {
    return {
      updatedConfig: JSON.stringify(config, null, 2),
      error: snippetError,
    };
  }

  const snippet = JSON.parse(snippetString) as Record<string, any>;

  if (enabled) {
    const merged = deepMerge(deepClone(config), snippet);
    return {
      updatedConfig: JSON.stringify(merged, null, 2),
    };
  }

  const cloned = deepClone(config);
  deepRemove(cloned, snippet);
  return {
    updatedConfig: JSON.stringify(cloned, null, 2),
  };
};

// 检查当前配置是否已包含通用配置片段
export const hasCommonConfigSnippet = (
  jsonString: string,
  snippetString: string,
): boolean => {
  try {
    if (!snippetString.trim()) return false;
    const config = jsonString ? JSON.parse(jsonString) : {};
    const snippet = JSON.parse(snippetString);
    if (!isPlainObject(snippet)) return false;
    return isSubset(config, snippet);
  } catch (err) {
    return false;
  }
};

// 读取配置中的 API Key（支持 Claude, Codex, Gemini）
export const getApiKeyFromConfig = (
  jsonString: string,
  appType?: string,
): string => {
  try {
    const config = JSON.parse(jsonString);
    const env = config?.env;

    if (!env) return "";

    // Gemini API Key
    if (appType === "gemini") {
      const geminiKey = env.GEMINI_API_KEY;
      return typeof geminiKey === "string" ? geminiKey : "";
    }

    // Codex API Key
    if (appType === "codex") {
      const codexKey = env.CODEX_API_KEY;
      return typeof codexKey === "string" ? codexKey : "";
    }

    // Claude API Key (优先 ANTHROPIC_AUTH_TOKEN，其次 ANTHROPIC_API_KEY)
    const token = env.ANTHROPIC_AUTH_TOKEN;
    const apiKey = env.ANTHROPIC_API_KEY;
    const value =
      typeof token === "string"
        ? token
        : typeof apiKey === "string"
          ? apiKey
          : "";
    return value;
  } catch (err) {
    return "";
  }
};

// 模板变量替换
export const applyTemplateValues = (
  config: any,
  templateValues: Record<string, TemplateValueConfig> | undefined,
): any => {
  const resolvedValues = Object.fromEntries(
    Object.entries(templateValues ?? {}).map(([key, value]) => {
      const resolvedValue =
        value.editorValue !== undefined
          ? value.editorValue
          : (value.defaultValue ?? "");
      return [key, resolvedValue];
    }),
  );

  const replaceInString = (str: string): string => {
    return Object.entries(resolvedValues).reduce((acc, [key, value]) => {
      const placeholder = `\${${key}}`;
      if (!acc.includes(placeholder)) {
        return acc;
      }
      return acc.split(placeholder).join(value ?? "");
    }, str);
  };

  const traverse = (obj: any): any => {
    if (typeof obj === "string") {
      return replaceInString(obj);
    }
    if (Array.isArray(obj)) {
      return obj.map(traverse);
    }
    if (obj && typeof obj === "object") {
      const result: any = {};
      for (const [key, value] of Object.entries(obj)) {
        result[key] = traverse(value);
      }
      return result;
    }
    return obj;
  };

  return traverse(config);
};

// 判断配置中是否存在 API Key 字段
export const hasApiKeyField = (
  jsonString: string,
  appType?: string,
): boolean => {
  try {
    const config = JSON.parse(jsonString);
    const env = config?.env ?? {};

    if (appType === "gemini") {
      return Object.prototype.hasOwnProperty.call(env, "GEMINI_API_KEY");
    }

    if (appType === "codex") {
      return Object.prototype.hasOwnProperty.call(env, "CODEX_API_KEY");
    }

    return (
      Object.prototype.hasOwnProperty.call(env, "ANTHROPIC_AUTH_TOKEN") ||
      Object.prototype.hasOwnProperty.call(env, "ANTHROPIC_API_KEY")
    );
  } catch (err) {
    return false;
  }
};

// 写入/更新配置中的 API Key，默认不新增缺失字段
export const setApiKeyInConfig = (
  jsonString: string,
  apiKey: string,
  options: { createIfMissing?: boolean; appType?: string } = {},
): string => {
  const { createIfMissing = false, appType } = options;
  try {
    const config = JSON.parse(jsonString);
    if (!config.env) {
      if (!createIfMissing) return jsonString;
      config.env = {};
    }
    const env = config.env as Record<string, any>;

    // Gemini API Key
    if (appType === "gemini") {
      if ("GEMINI_API_KEY" in env) {
        env.GEMINI_API_KEY = apiKey;
      } else if (createIfMissing) {
        env.GEMINI_API_KEY = apiKey;
      } else {
        return jsonString;
      }
      return JSON.stringify(config, null, 2);
    }

    // Codex API Key
    if (appType === "codex") {
      if ("CODEX_API_KEY" in env) {
        env.CODEX_API_KEY = apiKey;
      } else if (createIfMissing) {
        env.CODEX_API_KEY = apiKey;
      } else {
        return jsonString;
      }
      return JSON.stringify(config, null, 2);
    }

    // Claude API Key (优先写入已存在的字段；若两者均不存在且允许创建，则默认创建 AUTH_TOKEN 字段)
    if ("ANTHROPIC_AUTH_TOKEN" in env) {
      env.ANTHROPIC_AUTH_TOKEN = apiKey;
    } else if ("ANTHROPIC_API_KEY" in env) {
      env.ANTHROPIC_API_KEY = apiKey;
    } else if (createIfMissing) {
      env.ANTHROPIC_AUTH_TOKEN = apiKey;
    } else {
      return jsonString;
    }
    return JSON.stringify(config, null, 2);
  } catch (err) {
    return jsonString;
  }
};

// ========== TOML Config Utilities ==========

export interface UpdateTomlCommonConfigResult {
  updatedConfig: string;
  error?: string;
}

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cleanupTomlAfterRemoval = (value: string): string => {
  const cleaned = value.replace(/\n{3,}/g, "\n\n").trim();
  return cleaned ? `${cleaned}\n` : "";
};

const finalizeTomlConfig = (value: string): string => {
  const trimmed = value.trim();
  return trimmed ? `${trimmed}\n` : "";
};

const removeTomlCommonConfigSnippet = (
  tomlString: string,
  snippetString: string,
): { updated: string; removed: boolean } => {
  const trimmedSnippet = snippetString.trim();
  if (!trimmedSnippet) {
    return { updated: tomlString, removed: false };
  }

  const escapedSnippet = escapeRegExp(trimmedSnippet);
  const escapedRawSnippet = escapeRegExp(snippetString);

  const patterns = [
    new RegExp(`\\n*${escapedSnippet}\\n*`, "g"),
    new RegExp(escapedRawSnippet, "g"),
  ];

  let updated = tomlString;
  patterns.forEach((pattern) => {
    updated = updated.replace(pattern, "\n");
  });

  if (updated === tomlString) {
    return { updated: tomlString, removed: false };
  }

  return {
    updated: cleanupTomlAfterRemoval(updated),
    removed: true,
  };
};

// 将通用配置片段写入/移除 TOML 配置
export const updateTomlCommonConfigSnippet = (
  tomlString: string,
  snippetString: string,
  enabled: boolean,
): UpdateTomlCommonConfigResult => {
  if (!snippetString.trim()) {
    // 如果片段为空，直接返回原始配置
    return {
      updatedConfig: tomlString,
    };
  }

  if (enabled) {
    const { updated: baseConfig } = removeTomlCommonConfigSnippet(
      tomlString,
      snippetString,
    );

    const needsNewline = baseConfig && !baseConfig.endsWith("\n");
    const updatedConfig =
      baseConfig + (needsNewline ? "\n\n" : "\n") + snippetString;

    return {
      updatedConfig: finalizeTomlConfig(updatedConfig),
    };
  } else {
    const { updated, removed } = removeTomlCommonConfigSnippet(
      tomlString,
      snippetString,
    );
    if (removed) {
      return {
        updatedConfig: updated,
      };
    }
    return {
      updatedConfig: tomlString,
    };
  }
};

// 检查 TOML 配置是否已包含通用配置片段
export const hasTomlCommonConfigSnippet = (
  tomlString: string,
  snippetString: string,
): boolean => {
  if (!snippetString.trim()) return false;

  // 简单检查配置是否包含片段内容
  // 去除空白字符后比较，避免格式差异影响
  const normalizeWhitespace = (str: string) => str.replace(/\s+/g, " ").trim();

  return normalizeWhitespace(tomlString).includes(
    normalizeWhitespace(snippetString),
  );
};

// ========== Codex provider connection fields ==========

function activeCodexProvider(root: Record<string, unknown>) {
  const selected = root.model_provider;
  const providers = root.model_providers;
  if (
    typeof selected !== "string" ||
    !isPlainObject(providers) ||
    !Object.prototype.hasOwnProperty.call(providers, selected)
  )
    return undefined;
  const provider = providers[selected];
  return isPlainObject(provider) ? provider : undefined;
}

function canonicalToml(value: unknown) {
  return JSON.stringify(value, (_key, entry) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.keys(entry)
            .sort()
            .map((key) => [key, entry[key]]),
        )
      : entry,
  );
}

export const extractCodexBaseUrl = (
  configText: string | undefined | null,
): string | undefined => {
  try {
    const root = parseToml(normalizeQuotes(configText ?? ""));
    const url =
      activeCodexProvider(root)?.base_url ??
      root.openai_base_url ??
      root.base_url;
    return typeof url === "string" ? url : undefined;
  } catch {
    return undefined;
  }
};

export const extractCodexBearerToken = (
  configText: string,
): string | undefined => {
  try {
    const token = activeCodexProvider(
      parseToml(normalizeQuotes(configText)),
    )?.experimental_bearer_token;
    return typeof token === "string" ? token : undefined;
  } catch {
    return undefined;
  }
};

export const getCodexBaseUrl = (
  provider: { settingsConfig?: Record<string, any> } | undefined | null,
): string | undefined => {
  const text = provider?.settingsConfig?.config;
  return extractCodexBaseUrl(typeof text === "string" ? text : undefined);
};

function patchCodexConnection(
  configText: string,
  field: "base_url" | "experimental_bearer_token",
  value: string,
): string {
  try {
    const text = normalizeQuotes(configText);
    const expected = parseToml(text);
    const provider = activeCodexProvider(expected);
    const target = provider ?? expected;
    const key =
      field === "base_url" && !provider && "openai_base_url" in target
        ? "openai_base_url"
        : field;
    const keepField = value !== "" || field === "experimental_bearer_token";
    if (keepField) target[key] = value;
    else delete target[key];

    const candidates = [];
    for (const match of text.matchAll(
      /^([ \t]*)(base_url|openai_base_url|experimental_bearer_token)([ \t]*=[ \t]*)(?:"(?:\\.|[^"\\])*"|'[^']*')([ \t]*(?:#[^\r\n]*)?)(\r?\n|$)/gm,
    )) {
      if (match[2] !== key) continue;
      const replacement = keepField
        ? `${match[1]}${key}${match[3]}${JSON.stringify(value)}${match[4]}${match[5]}`
        : "";
      candidates.push(
        text.slice(0, match.index) +
          replacement +
          text.slice(match.index + match[0].length),
      );
    }
    if (value && !provider) {
      const prefix = text && !text.endsWith("\n") ? text + "\n" : text;
      candidates.push(prefix + key + " = " + JSON.stringify(value) + "\n");
    }
    candidates.push(text);
    for (const candidate of candidates) {
      try {
        if (canonicalToml(parseToml(candidate)) === canonicalToml(expected))
          return candidate;
      } catch {
        // Try another matching field.
      }
    }
    return stringifyToml(expected);
  } catch {
    return configText;
  }
}

export const setCodexBaseUrl = (configText: string, baseUrl: string): string =>
  patchCodexConnection(
    configText,
    "base_url",
    baseUrl.trim().replace(/\s+/g, "").replace(/\/+$/, ""),
  );

export const setCodexBearerToken = (
  configText: string,
  token: string,
): string =>
  patchCodexConnection(configText, "experimental_bearer_token", token);

// ========== Codex model name utils ==========

// 从 Codex 的 TOML 配置文本中提取 model 字段（支持单/双引号）
export const extractCodexModelName = (
  configText: string | undefined | null,
): string | undefined => {
  try {
    const model = parseToml(normalizeQuotes(configText ?? "")).model;
    return typeof model === "string" ? model : undefined;
  } catch {
    return undefined;
  }
};

// Check parsed values before accepting a text edit: a model-looking line inside
// developer_instructions or a nested table must never be edited as a root key.
export const setCodexModelName = (
  configText: string,
  modelName: string,
): string => {
  try {
    const text = normalizeQuotes(configText);
    const expected = parseToml(text);
    const model = modelName.trim();
    if (model) expected.model = model;
    else delete expected.model;
    const replacement = model ? `model = ${JSON.stringify(model)}\n` : "";
    const candidates = [
      ...text.matchAll(/^(?:model|"model"|'model')\s*=[^\r\n]*(?:\r?\n|$)/gm),
    ].map(
      (match) =>
        text.slice(0, match.index) +
        replacement +
        text.slice(match.index! + match[0].length),
    );
    if (model) {
      for (const match of text.matchAll(
        /^model_provider\s*=[^\r\n]*(?:\r?\n|$)/gm,
      )) {
        const at = match.index! + match[0].length;
        candidates.push(text.slice(0, at) + replacement + text.slice(at));
      }
      candidates.push(replacement + text);
    } else candidates.push(text);
    for (const candidate of candidates) {
      try {
        if (canonicalToml(parseToml(candidate)) === canonicalToml(expected))
          return candidate;
      } catch {
        /* next candidate */
      }
    }
    return stringifyToml(expected);
  } catch {
    return configText;
  }
};
