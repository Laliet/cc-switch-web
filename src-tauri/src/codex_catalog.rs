//! Native Codex model catalogs, scoped to this Web installation.
use crate::{
    codex_config::{get_codex_auth_path, get_codex_config_dir, get_codex_config_path},
    config::atomic_write,
    error::AppError,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};
use toml_edit::{value, DocumentMut, Item, TableLike};

pub const FILENAME: &str = "cc-switch-web-model-catalog.json";
const MARKER: &str = "_cc_switch_web";
pub(crate) const CLIENT_VERSION: &str = "0.174.0";
pub(crate) const EFFORTS: &[&str] = &[
    "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra",
];

fn invalid(message: &str) -> AppError {
    AppError::Config(message.into())
}
pub fn path() -> Result<PathBuf, AppError> {
    Ok(get_codex_config_dir()?.join(FILENAME))
}
pub fn snapshot() -> Result<Option<Vec<u8>>, AppError> {
    read_optional(&path()?)
}
fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(AppError::io(path, e)),
    }
}
pub fn restore(path: &Path, bytes: &Option<Vec<u8>>) -> Result<(), AppError> {
    if read_optional(path)? == *bytes {
        return Ok(());
    }
    if let Some(bytes) = bytes {
        atomic_write(path, bytes)
    } else {
        match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::io(path, e)),
        }
    }
}
fn owned(bytes: &[u8]) -> bool {
    serde_json::from_slice::<Value>(bytes)
        .ok()
        .is_some_and(|v| v.pointer("/_cc_switch_web/version").and_then(Value::as_u64) == Some(1))
}
fn is_ours(pointer: &str, path: &Path) -> bool {
    pointer == FILENAME || Path::new(pointer) == path
}
fn document(text: &str) -> Result<DocumentMut, AppError> {
    text.parse::<DocumentMut>()
        .map_err(|e| invalid(&format!("Invalid Codex TOML: {e}")))
}
fn specs(settings: &Value) -> Result<Vec<&Value>, AppError> {
    let Some(catalog) = settings.get("modelCatalog") else {
        return Ok(vec![]);
    };
    let models = catalog
        .get("models")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("modelCatalog.models 必须为数组"))?;
    if models.len() > 256 {
        return Err(invalid("模型目录最多支持 256 个条目"));
    }
    let mut seen = HashSet::new();
    for spec in models {
        let id = spec
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if id.is_empty() || id.len() > 256 || id.chars().any(char::is_control) || !seen.insert(id) {
            return Err(invalid("模型名必须非空、不重复，且不能包含控制字符"));
        }
        if spec
            .get("contextWindow")
            .is_some_and(|v| !v.is_null() && v.as_str() != Some(""))
            && window(spec).is_none()
        {
            return Err(invalid("上下文窗口必须为正整数"));
        }
        if let Some(levels) = spec.get("reasoningLevels").filter(|v| !v.is_null()) {
            let levels = levels
                .as_array()
                .ok_or_else(|| invalid("思考等级必须为数组"))?;
            if levels
                .iter()
                .any(|v| !v.as_str().is_some_and(|s| EFFORTS.contains(&s)))
            {
                return Err(invalid("不支持的思考等级"));
            }
        }
        if let Some(default) = spec
            .get("defaultReasoningLevel")
            .filter(|v| !v.is_null() && v.as_str() != Some(""))
        {
            if !default.as_str().is_some_and(|s| EFFORTS.contains(&s)) {
                return Err(invalid("不支持的默认思考等级"));
            }
            if spec
                .get("reasoningLevels")
                .and_then(Value::as_array)
                .is_some_and(|levels| !levels.is_empty() && !levels.contains(default))
            {
                return Err(invalid("默认思考等级必须包含在支持的等级中"));
            }
        }
    }
    Ok(models.iter().collect())
}
fn catalog_integer(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

fn context_window(value: &Value) -> Option<u64> {
    catalog_integer(value).filter(|v| *v > 0 && *v <= 9_007_199_254_740_991)
}

fn window(spec: &Value) -> Option<u64> {
    spec.get("contextWindow").and_then(context_window)
}

fn configured(value: &Value) -> bool {
    !value.is_null() && value.as_str() != Some("")
}

const SUBAGENT_FIELDS: [(&str, &str); 2] = [
    ("subagentModel", "default_subagent_model"),
    ("subagentEffort", "default_subagent_reasoning_effort"),
];

pub fn validate(settings: &Value) -> Result<(), AppError> {
    let options = &settings["modelCatalog"];
    if configured(&options["defaultContextWindow"])
        && context_window(&options["defaultContextWindow"]).is_none()
    {
        return Err(invalid("默认上下文窗口必须为正整数 Token"));
    }
    if configured(&options["compactRatio"])
        && !catalog_integer(&options["compactRatio"]).is_some_and(|ratio| (1..=90).contains(&ratio))
    {
        return Err(invalid("自动压缩比例必须是 1～90 的整数"));
    }
    if configured(&options["subagentModel"])
        && !options["subagentModel"]
            .as_str()
            .is_some_and(|id| id.len() <= 256 && !id.chars().any(char::is_control))
    {
        return Err(invalid("子代理模型名称无效"));
    }
    if configured(&options["subagentEffort"])
        && !options["subagentEffort"]
            .as_str()
            .is_some_and(|effort| EFFORTS.contains(&effort))
    {
        return Err(invalid("子代理思考等级无效"));
    }
    let rows = specs(settings)?;
    if rows.is_empty() {
        return Ok(());
    }
    let doc = document(settings.get("config").and_then(Value::as_str).unwrap_or(""))?;
    if let Some(model) = doc
        .get("model")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        if !rows.iter().any(|row| {
            row["model"]
                .as_str()
                .is_some_and(|s| s.trim() == model.trim())
        }) {
            return Err(invalid("默认模型必须包含在模型目录中"));
        }
    }
    let generated = catalog(settings, &rows);
    for entry in generated["models"].as_array().unwrap() {
        if let Some(default) = entry
            .get("default_reasoning_level")
            .filter(|v| !v.is_null())
        {
            if !entry["supported_reasoning_levels"]
                .as_array()
                .unwrap()
                .iter()
                .any(|l| l.get("effort") == Some(default))
            {
                return Err(invalid(
                    "默认思考等级不在该模型支持的等级中，请同时选择支持的思考等级",
                ));
            }
        }
    }
    Ok(())
}

fn catalog(settings: &Value, rows: &[&Value]) -> Value {
    // Bundled, account-independent official metadata exported from codex 0.174.0.
    let official: Value =
        serde_json::from_str(include_str!("resources/codex-web-official-0.174.0.json"))
            .expect("bundled catalog");
    let generic: Value =
        serde_json::from_str(include_str!("resources/codex-web-native-template.json"))
            .expect("native template");
    let options = &settings["modelCatalog"];
    let inherits = options["inheritWindows"].as_bool() == Some(true);
    let default_window = context_window(&options["defaultContextWindow"]);
    let compact_ratio = catalog_integer(&options["compactRatio"]).unwrap_or(80);
    let entries: Vec<Value> = rows
        .iter()
        .enumerate()
        .map(|(index, spec)| {
            let id = spec["model"].as_str().unwrap().trim();
            let native = official["models"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|m| {
                    m["slug"].as_str().is_some_and(|slug| {
                        id == slug
                            || id
                                .strip_prefix("openai/")
                                .is_some_and(|suffix| suffix == slug)
                    })
                })
                .next();
            let mut entry = native.unwrap_or(&generic).clone();
            let obj = entry.as_object_mut().unwrap();
            obj.insert("slug".into(), json!(id));
            obj.insert(
                "display_name".into(),
                json!(spec
                    .get("displayName")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(id)),
            );
            obj.insert("visibility".into(), json!("list"));
            obj.insert("supported_in_api".into(), json!(true));
            obj.insert("priority".into(), json!(index));
            obj.insert("supports_reasoning_summaries".into(), json!(true));
            obj.entry("supports_parallel_tool_calls")
                .or_insert(json!(native.is_some()));
            let fast = spec.get("fast").and_then(Value::as_bool) == Some(true);
            obj.insert(
                "service_tiers".into(),
                if fast {
                    json!([{"id":"priority","name":"Fast","description":"Fast processing"}])
                } else {
                    json!([])
                },
            );
            obj.insert(
                "additional_speed_tiers".into(),
                if fast { json!(["fast"]) } else { json!([]) },
            );
            for field in ["upgrade", "availability_nux"] {
                obj.insert(field.into(), Value::Null);
            }
            obj.insert(
                "use_responses_lite".into(),
                json!(spec.get("lite").and_then(Value::as_bool).unwrap_or(false)),
            );
            // Like upstream sink_row_windows(), set both bounds for a configured
            // window. Template rows keep their own nominal window and maximum.
            let size = window(spec).or_else(|| {
                if inherits {
                    default_window.or_else(|| context_window(&spec["templateContextWindow"]))
                } else if native.is_none() {
                    Some(128_000)
                } else {
                    None
                }
            });
            if let Some(size) = size {
                obj.insert("context_window".into(), json!(size));
                obj.insert("max_context_window".into(), json!(size));
            }
            if inherits {
                // Codex 0.174 independently caps the threshold at 90% of
                // nominal context and reserves effective context separately.
                if let Some(context) = obj
                    .get("context_window")
                    .and_then(context_window)
                    .or_else(|| obj.get("max_context_window").and_then(context_window))
                {
                    let limit = (u128::from(context) * u128::from(compact_ratio) / 100) as u64;
                    obj.insert("auto_compact_token_limit".into(), json!(limit));
                }
            }
            if native.is_none() {
                obj.insert("input_modalities".into(), json!(["text"]));
            }
            if let Some(levels) = spec
                .get("reasoningLevels")
                .and_then(Value::as_array)
                .filter(|v| !v.is_empty())
            {
                let source = obj
                    .get("supported_reasoning_levels")
                    .and_then(Value::as_array);
                let supported = levels
                    .iter()
                    .map(|effort| {
                        source
                            .and_then(|items| items.iter().find(|item| &item["effort"] == effort))
                            .cloned()
                            .unwrap_or_else(|| json!({"effort":effort,"description":effort}))
                    })
                    .collect();
                obj.insert("supported_reasoning_levels".into(), Value::Array(supported));
                if !levels.contains(obj.get("default_reasoning_level").unwrap_or(&Value::Null)) {
                    obj.insert(
                        "default_reasoning_level".into(),
                        levels.last().unwrap().clone(),
                    );
                }
            }
            if let Some(level) = spec
                .get("defaultReasoningLevel")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                obj.insert("default_reasoning_level".into(), json!(level));
            }
            entry
        })
        .collect();
    json!({"models":entries, MARKER:{"version":1,"modelCatalog":settings["modelCatalog"]}})
}

// None = keep file, Some(None) = remove ours, Some(Some(bytes)) = publish catalog.
fn prepare(
    settings: &Value,
    source: &str,
    live: &str,
    path: &Path,
    old: &Option<Vec<u8>>,
) -> Result<(String, Option<Option<Vec<u8>>>), AppError> {
    validate(settings)?;
    let rows = specs(settings)?;
    let mut doc = document(source)?;
    let live_doc = document(live)?;
    let pointer = |d: &DocumentMut| {
        d.get("model_catalog_json")
            .and_then(|v| v.as_str())
            .map(str::to_string)
    };
    if rows.is_empty() {
        let remove = old.as_ref().is_some_and(|b| owned(b));
        if pointer(&doc).is_some_and(|s| is_ours(&s, path)) {
            if let Some(previous) = settings
                .pointer("/modelCatalog/previousCatalogPointer")
                .and_then(Value::as_str)
                .filter(|pointer| !pointer.is_empty() && !is_ours(pointer, path))
            {
                doc["model_catalog_json"] = value(previous);
            } else {
                doc.remove("model_catalog_json");
            }
        }
        return Ok((doc.to_string(), remove.then_some(None)));
    }
    let replace = settings
        .pointer("/modelCatalog/replaceExistingCatalog")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !replace
        && [pointer(&doc), pointer(&live_doc)]
            .iter()
            .flatten()
            .any(|s| !is_ours(s, path))
    {
        return Err(invalid(
            "已有其他模型目录。请在模型映射表勾选允许替换目录引用；原目录文件会保留。",
        ));
    }
    if old.as_ref().is_some_and(|b| !owned(b)) {
        return Err(invalid("Web 模型目录路径已被其他文件占用，未覆盖该文件"));
    }
    doc["model_catalog_json"] = value(path.to_string_lossy().to_string());
    if doc
        .get("model")
        .and_then(|v| v.as_str())
        .is_none_or(|s| s.trim().is_empty())
    {
        doc["model"] = value(rows[0]["model"].as_str().unwrap().trim());
    }
    let output = serde_json::to_vec_pretty(&catalog(settings, &rows))
        .map_err(|e| invalid(&e.to_string()))?;
    Ok((doc.to_string(), Some(Some(output))))
}

// Preserve the existing spelling, comments and spacing for unchanged values.
fn patch_value(table: &mut dyn TableLike, key: &str, requested: &Item) {
    if let (Some(current), Some(next)) = (
        table.get_mut(key).and_then(Item::as_value_mut),
        requested.as_value(),
    ) {
        let mut old_value = current.clone();
        let mut new_value = next.clone();
        old_value.decor_mut().clear();
        new_value.decor_mut().clear();
        let unchanged = match (old_value.as_str(), new_value.as_str()) {
            (Some(old), Some(new)) => old == new,
            _ => old_value.to_string() == new_value.to_string(),
        };
        if !unchanged {
            *new_value.decor_mut() = current.decor().clone();
            *current = new_value;
        }
    } else {
        table.insert(key, requested.clone());
    }
}

fn patch_provider_config(source: &str, live: &str, settings: &Value) -> Result<String, AppError> {
    let requested = document(source)?;
    let mut current = if live.trim().is_empty() {
        requested.clone()
    } else {
        document(live)?
    };
    for key in [
        "model_provider",
        "openai_base_url",
        "base_url",
        "model_catalog_json",
    ] {
        if let Some(item) = requested.get(key) {
            patch_value(current.as_table_mut(), key, item);
        } else {
            current.remove(key);
        }
    }
    if let Some(model) = requested
        .get("model")
        .filter(|item| item.as_str().is_some_and(|name| !name.trim().is_empty()))
    {
        patch_value(current.as_table_mut(), "model", model);
    } else if !specs(settings)?.is_empty() {
        // A custom list without an explicit default uses its first row.
        current.remove("model");
    }

    let provider_table = |doc: &DocumentMut| {
        doc.get("model_provider")
            .and_then(Item::as_str)
            .map(str::to_owned)
    };
    if let Some(id) = provider_table(&requested) {
        let target = requested
            .get("model_providers")
            .and_then(|table| table.get(&id));
        if let Some(target) = target {
            if !current.contains_key("model_providers") {
                current["model_providers"] = Item::Table(toml_edit::Table::new());
            }
            let providers = current["model_providers"]
                .as_table_like_mut()
                .ok_or_else(|| invalid("Codex model_providers 必须为表"))?;
            if let (Some(existing), Some(target_fields)) = (
                providers.get_mut(&id).and_then(Item::as_table_like_mut),
                target.as_table_like(),
            ) {
                // The selected table belongs to the incoming provider. Drop missing
                // fields so old headers, tokens and endpoint options cannot carry over.
                let retired: Vec<_> = existing
                    .iter()
                    .filter(|(key, _)| !target_fields.contains_key(key))
                    .map(|(key, _)| key.to_owned())
                    .collect();
                for key in retired {
                    existing.remove(&key);
                }
                for (key, item) in target_fields.iter() {
                    patch_value(existing, key, item);
                }
            } else {
                providers.insert(&id, target.clone());
            }
        } else if let Some(providers) = current
            .get_mut("model_providers")
            .and_then(Item::as_table_like_mut)
        {
            providers.remove(&id);
        }
    }
    Ok(current.to_string())
}

fn provider_auth(requested: &Value, config: &str, old: Option<&[u8]>) -> Result<Value, AppError> {
    let doc = document(config)?;
    let provider = doc
        .get("model_provider")
        .and_then(Item::as_str)
        .and_then(|id| doc.get("model_providers")?.get(id));
    let api_key = requested.get("OPENAI_API_KEY");
    let has_config_auth = provider.is_some_and(|table| {
        ["experimental_bearer_token", "env_key"].iter().any(|key| {
            table
                .get(key)
                .and_then(Item::as_str)
                .is_some_and(|token| !token.trim().is_empty())
        })
    });
    if !has_config_auth
        && !api_key
            .and_then(Value::as_str)
            .is_some_and(|key| !key.trim().is_empty())
    {
        // A native login supplies an auth bundle, not an individual API key.
        return Ok(requested.clone());
    }

    let mut auth = old
        .map(serde_json::from_slice)
        .transpose()
        .map_err(|error| invalid(&format!("Invalid Codex auth.json: {error}")))?
        .unwrap_or_else(|| json!({}));
    let fields = auth
        .as_object_mut()
        .ok_or_else(|| invalid("Codex auth 必须为对象"))?;
    if !has_config_auth && api_key.is_some() {
        // Legacy API-key auth must not keep an active native login from the
        // provider being switched away from.
        for key in [
            "tokens",
            "personal_access_token",
            "agent_identity",
            "bedrock_api_key",
        ] {
            fields.remove(key);
        }
        if let Some(mode) = requested.get("auth_mode") {
            fields.insert("auth_mode".into(), mode.clone());
        } else if fields.get("auth_mode").and_then(Value::as_str) != Some("apikey") {
            fields.remove("auth_mode");
        }
    }
    if let Some(key) = api_key {
        fields.insert("OPENAI_API_KEY".into(), key.clone());
    } else {
        fields.remove("OPENAI_API_KEY");
    }
    Ok(auth)
}

pub fn write_provider(settings: &Value) -> Result<(), AppError> {
    write_paths(
        settings,
        &get_codex_auth_path()?,
        &get_codex_config_path()?,
        &path()?,
        true,
    )
}
pub fn publish_during_takeover(settings: &Value) -> Result<(), AppError> {
    let auth_path = get_codex_auth_path()?;
    let config_path = get_codex_config_path()?;
    let auth: Value =
        serde_json::from_slice(&fs::read(&auth_path).map_err(|e| AppError::io(&auth_path, e))?)
            .map_err(|e| invalid(&e.to_string()))?;
    let live = fs::read_to_string(&config_path).map_err(|e| AppError::io(&config_path, e))?;
    let mut doc = document(&live)?;
    let requested = document(settings.get("config").and_then(Value::as_str).unwrap_or(""))?;
    if let Some(model) = requested.get("model") {
        doc["model"] = model.clone();
    } else {
        doc.remove("model");
    }
    let mut projected = settings.clone();
    projected["auth"] = auth;
    projected["config"] = json!(doc.to_string());
    write_paths(&projected, &auth_path, &config_path, &path()?, false)
}
// A previous Web-owned value can be retired on switch if it still matches
// what Web wrote. A hand-edited or pre-existing [agents] value takes precedence.
fn sync_catalog_subagents(
    config: String,
    catalog_change: &mut Option<Option<Vec<u8>>>,
    settings: &Value,
    old_catalog: Option<&[u8]>,
    apply_requested: bool,
) -> Result<String, AppError> {
    let mut doc = document(&config)?;
    let previous = old_catalog
        .filter(|bytes| owned(bytes))
        .and_then(|bytes| serde_json::from_slice::<Value>(bytes).ok());
    let old_fields = previous
        .as_ref()
        .and_then(|value| value.pointer("/_cc_switch_web/managedAgents"));
    let mut applied = serde_json::Map::new();
    for (option, key) in SUBAGENT_FIELDS {
        let requested = catalog_change
            .as_ref()
            .filter(|_| apply_requested)
            .and_then(Option::as_ref)
            .and_then(|_| settings["modelCatalog"][option].as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty());
        if requested.is_none() && old_fields.and_then(|fields| fields[key].as_str()).is_none() {
            continue;
        }
        if !doc.contains_key("agents") {
            if requested.is_none() {
                continue;
            }
            doc["agents"] = Item::Table(toml_edit::Table::new());
        }
        let Some(agents) = doc.get_mut("agents").and_then(Item::as_table_like_mut) else {
            continue;
        };
        let ours = old_fields
            .and_then(|fields| fields[key].as_str())
            .is_some_and(|old| agents.get(key).and_then(Item::as_str) == Some(old));
        if let Some(requested) = requested.filter(|_| ours || !agents.contains_key(key)) {
            patch_value(agents, key, &value(requested));
            applied.insert(key.to_string(), json!(requested));
        } else if ours {
            agents.remove(key);
        }
    }
    if !applied.is_empty() {
        if let Some(Some(bytes)) = catalog_change {
            let mut catalog: Value =
                serde_json::from_slice(bytes).map_err(|e| invalid(&e.to_string()))?;
            catalog[MARKER]["managedAgents"] = Value::Object(applied);
            *bytes = serde_json::to_vec_pretty(&catalog).map_err(|e| invalid(&e.to_string()))?;
        }
    }
    Ok(doc.to_string())
}

fn write_paths(
    settings: &Value,
    auth_path: &Path,
    config_path: &Path,
    catalog_path: &Path,
    incremental: bool,
) -> Result<(), AppError> {
    let auth = settings
        .get("auth")
        .filter(|v| v.is_object())
        .ok_or_else(|| invalid("Codex auth 必须为对象"))?;
    let old_auth = read_optional(auth_path)?;
    let old_config = read_optional(config_path)?;
    let old_catalog = read_optional(catalog_path)?;
    let live = old_config
        .as_ref()
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .unwrap_or_default();
    let source = settings.get("config").and_then(Value::as_str).unwrap_or("");
    let (source, auth) = if incremental {
        (
            patch_provider_config(source, &live, settings)?,
            provider_auth(auth, source, old_auth.as_deref())?,
        )
    } else {
        (source.to_owned(), auth.clone())
    };
    let (mut config, mut catalog_change) =
        prepare(settings, &source, &live, catalog_path, &old_catalog)?;
    config = sync_catalog_subagents(
        config,
        &mut catalog_change,
        settings,
        old_catalog.as_deref(),
        incremental,
    )?;
    let auth_unchanged = old_auth
        .as_deref()
        .and_then(|bytes| serde_json::from_slice::<Value>(bytes).ok())
        .is_some_and(|old| old == auth);
    let auth_bytes = if auth_unchanged {
        old_auth.clone()
    } else {
        Some(serde_json::to_vec_pretty(&auth).map_err(|e| invalid(&e.to_string()))?)
    };
    let outcome = (|| {
        if let Some(bytes) = &catalog_change {
            restore(catalog_path, bytes)?;
        }
        restore(auth_path, &auth_bytes)?;
        restore(config_path, &Some(config.into_bytes()))
    })();
    if let Err(error) = outcome {
        // Restore all three files even when one restoration fails.
        let restores = [
            restore(catalog_path, &old_catalog),
            restore(auth_path, &old_auth),
            restore(config_path, &old_config),
        ];
        if let Some(rollback) = restores.into_iter().find_map(Result::err) {
            return Err(invalid(&format!("{error}; rollback failed: {rollback}")));
        }
        return Err(error);
    }
    Ok(())
}

pub fn live_settings(auth: Value, config: String) -> Result<Value, AppError> {
    let mut settings = json!({"auth":auth,"config":config});
    let p = path()?;
    let doc = document(settings["config"].as_str().unwrap())?;
    if doc
        .get("model_catalog_json")
        .and_then(|v| v.as_str())
        .is_some_and(|s| is_ours(s, &p))
    {
        if let Some(bytes) = read_optional(&p)? {
            if owned(&bytes) {
                let catalog: Value =
                    serde_json::from_slice(&bytes).map_err(|e| invalid(&e.to_string()))?;
                settings["modelCatalog"] = catalog[MARKER]["modelCatalog"].clone();
            }
        }
    }
    Ok(settings)
}
