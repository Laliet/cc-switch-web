#![cfg(feature = "web-server")]

use axum::Json;
use serde::Deserialize;

use crate::services::model_fetch::{self, FetchedModel};
use crate::store::AppState;
use axum::extract::{Path, Query, State};
use std::sync::Arc;

use super::{ApiError, ApiResult};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchModelsPayload {
    pub base_url: String,
    pub api_key: String,
    pub npm: Option<String>,
    pub is_full_url: Option<bool>,
    pub models_url: Option<String>,
    pub codex: Option<bool>,
}

pub async fn fetch_models_for_config(
    Json(payload): Json<FetchModelsPayload>,
) -> ApiResult<Vec<FetchedModel>> {
    let models = if payload.codex.unwrap_or(false) {
        model_fetch::fetch_codex_models(
            &payload.base_url,
            &payload.api_key,
            payload.models_url.as_deref(),
        )
        .await
    } else {
        model_fetch::fetch_models(
            &payload.base_url,
            &payload.api_key,
            payload.npm.as_deref(),
            payload.is_full_url.unwrap_or(false),
            payload.models_url.as_deref(),
        )
        .await
    }
    .map_err(ApiError::bad_request)?;
    Ok(Json(models))
}

/// Cache lifetime is independent of the provider form and of Codex's live catalog.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexCacheRequest {
    provider_id: String,
    refresh: bool,
    #[serde(flatten)]
    connection: FetchModelsPayload,
}

#[derive(Clone, serde::Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexCacheEntry {
    models: Vec<FetchedModel>,
    fetched_at: i64,
}

#[derive(serde::Serialize, Deserialize)]
struct ScopedEntry {
    scope: String,
    started_at: i64,
    entry: CodexCacheEntry,
}

static CATALOG_CACHE_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub async fn codex_catalog_cache(
    Json(payload): Json<CodexCacheRequest>,
) -> ApiResult<Option<CodexCacheEntry>> {
    use sha2::{Digest, Sha256};

    let connection = payload.connection;
    let hash = |value: &[u8]| format!("{:x}", Sha256::digest(value));
    let scope = hash(
        &serde_json::to_vec(&(
            &connection.base_url,
            &connection.api_key,
            &connection.models_url,
        ))
        .expect("catalog scope can be serialized"),
    );
    let path = crate::config::get_app_config_dir()?
        .join("codex-model-cache")
        .join(format!("{}.json", hash(payload.provider_id.as_bytes())));
    let read = || -> Vec<ScopedEntry> {
        std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    };

    if !payload.refresh {
        return Ok(Json(
            read()
                .into_iter()
                .find(|row| row.scope == scope)
                .map(|row| row.entry),
        ));
    }

    let started_at = chrono::Utc::now().timestamp_micros();
    let models = model_fetch::fetch_codex_models(
        &connection.base_url,
        &connection.api_key,
        connection.models_url.as_deref(),
    )
    .await
    .map_err(ApiError::bad_request)?;
    let entry = CodexCacheEntry {
        models,
        fetched_at: chrono::Utc::now().timestamp_millis(),
    };
    let _lock = CATALOG_CACHE_WRITE
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let mut cached = read();
    if let Some(newer) = cached
        .iter()
        .find(|row| row.scope == scope && row.started_at > started_at)
    {
        return Ok(Json(Some(newer.entry.clone())));
    }
    cached.retain(|row| row.scope != scope);
    cached.insert(
        0,
        ScopedEntry {
            scope,
            started_at,
            entry: entry.clone(),
        },
    );
    cached.truncate(4);
    let bytes =
        serde_json::to_vec(&cached).map_err(|error| ApiError::bad_request(error.to_string()))?;
    std::fs::create_dir_all(path.parent().expect("cache path has parent"))
        .map_err(|error| crate::error::AppError::io(&path, error))?;
    crate::config::atomic_write(&path, &bytes)?;
    Ok(Json(Some(entry)))
}

pub async fn get_saved_codex_catalog(
    State(state): State<Arc<AppState>>,
    Path(provider_id): Path<String>,
) -> ApiResult<Vec<FetchedModel>> {
    Ok(Json(model_fetch::read_saved_codex_catalog(
        &state,
        &provider_id,
    )?))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexOauthModelsQuery {
    pub account_id: Option<String>,
}

pub async fn get_codex_oauth_models(
    State(state): State<Arc<AppState>>,
    Query(query): Query<CodexOauthModelsQuery>,
) -> ApiResult<Vec<FetchedModel>> {
    let models = model_fetch::fetch_codex_oauth_models(&state, query.account_id.as_deref())
        .await
        .map_err(ApiError::from)?;
    Ok(Json(models))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubCopilotModelsQuery {
    pub account_id: Option<String>,
}

pub async fn get_github_copilot_models(
    State(state): State<Arc<AppState>>,
    Query(query): Query<GithubCopilotModelsQuery>,
) -> ApiResult<Vec<FetchedModel>> {
    let models = model_fetch::fetch_github_copilot_models(&state, query.account_id.as_deref())
        .await
        .map_err(ApiError::from)?;
    Ok(Json(models))
}
