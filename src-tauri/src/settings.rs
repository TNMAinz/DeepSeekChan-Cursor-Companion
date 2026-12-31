use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SCHEMA_VERSION: u32 = 1;
pub const SETTINGS_DIR_NAME: &str = "DeepSeekChanCursor";
pub const SETTINGS_FILE_NAME: &str = "settings.json";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FollowOffset {
    #[default]
    RightBelow,
    LeftBelow,
    Above,
    Behind,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RenderingQuality {
    Low,
    Medium,
    #[default]
    High,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThemeMode {
    #[default]
    Light,
    Dark,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GeneralSettings {
    pub enabled: bool,
    pub start_with_windows: bool,
    pub launch_minimized: bool,
    pub show_preview: bool,
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            start_with_windows: false,
            launch_minimized: true,
            show_preview: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppearanceSettings {
    pub character_size: f32,
    pub opacity: f32,
    pub follow_offset: FollowOffset,
    pub follow_distance: f32,
    pub monitor_selection: String,
    pub visual_effects: bool,
    pub theme: ThemeMode,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            character_size: 132.0,
            opacity: 1.0,
            follow_offset: FollowOffset::RightBelow,
            follow_distance: 64.0,
            monitor_selection: "auto".to_string(),
            visual_effects: true,
            theme: ThemeMode::Light,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BehaviorSettings {
    pub follow_sensitivity: f32,
    pub acceleration: f32,
    pub smoothing: f32,
    pub walk_sensitivity: f32,
    pub run_sensitivity: f32,
    pub idle_delay: f32,
    pub sleep_delay: f32,
    pub uppies_frequency: f32,
    pub cursor_steal_frequency: f32,
    pub rice_idle_frequency: f32,
    pub watching_frequency: f32,
    pub click_reactions: bool,
    pub scroll_reactions: bool,
    pub blink_frequency: f32,
    pub secondary_animations: bool,
}

impl Default for BehaviorSettings {
    fn default() -> Self {
        Self {
            follow_sensitivity: 1.0,
            acceleration: 1.0,
            smoothing: 0.55,
            walk_sensitivity: 1.0,
            run_sensitivity: 1.0,
            idle_delay: 5.0,
            sleep_delay: 15.0,
            uppies_frequency: 1.0,
            cursor_steal_frequency: 1.0,
            rice_idle_frequency: 1.0,
            watching_frequency: 1.0,
            click_reactions: true,
            scroll_reactions: true,
            blink_frequency: 1.0,
            secondary_animations: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SoundSettings {
    pub enabled: bool,
    pub master_volume: f32,
    pub click_sound: bool,
    pub movement_sound: bool,
    pub reaction_sound: bool,
    pub sleep_sound: bool,
}

impl Default for SoundSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            master_volume: 0.4,
            click_sound: true,
            movement_sound: true,
            reaction_sound: true,
            sleep_sound: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PerformanceSettings {
    pub fps_limit: u32,
    pub rendering_quality: RenderingQuality,
    pub reduced_motion: bool,
    pub low_power_mode: bool,
    pub pause_when_inactive: bool,
}

impl Default for PerformanceSettings {
    fn default() -> Self {
        Self {
            fps_limit: 60,
            rendering_quality: RenderingQuality::High,
            reduced_motion: false,
            low_power_mode: false,
            pause_when_inactive: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub schema_version: u32,
    pub general: GeneralSettings,
    pub appearance: AppearanceSettings,
    pub behavior: BehaviorSettings,
    pub sound: SoundSettings,
    pub performance: PerformanceSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            general: GeneralSettings::default(),
            appearance: AppearanceSettings::default(),
            behavior: BehaviorSettings::default(),
            sound: SoundSettings::default(),
            performance: PerformanceSettings::default(),
        }
    }
}

fn clamp(value: f32, min: f32, max: f32) -> f32 {
    if value.is_finite() {
        value.clamp(min, max)
    } else {
        min
    }
}

fn snap_fps(value: u32) -> u32 {
    [30_u32, 60, 120]
        .into_iter()
        .min_by_key(|candidate| candidate.abs_diff(value))
        .unwrap_or(60)
}

impl Settings {
    /// Clamp every value into a safe, supported range. This is also the last line
    /// of defence against hand-edited or partially corrupted settings files.
    pub fn normalized(mut self) -> Self {
        self.schema_version = SCHEMA_VERSION;

        self.appearance.character_size = clamp(self.appearance.character_size, 80.0, 240.0).round();
        self.appearance.opacity = clamp(self.appearance.opacity, 0.25, 1.0);
        self.appearance.follow_distance =
            clamp(self.appearance.follow_distance, 32.0, 120.0).round();
        let monitor = self.appearance.monitor_selection.trim().to_string();
        self.appearance.monitor_selection = if monitor.is_empty() || monitor.len() > 128 {
            "auto".to_string()
        } else {
            monitor
        };

        self.behavior.follow_sensitivity = clamp(self.behavior.follow_sensitivity, 0.3, 2.0);
        self.behavior.acceleration = clamp(self.behavior.acceleration, 0.3, 2.0);
        self.behavior.smoothing = clamp(self.behavior.smoothing, 0.0, 1.0);
        self.behavior.walk_sensitivity = clamp(self.behavior.walk_sensitivity, 0.3, 2.0);
        self.behavior.run_sensitivity = clamp(self.behavior.run_sensitivity, 0.3, 2.0);
        self.behavior.idle_delay = clamp(self.behavior.idle_delay, 2.0, 60.0);
        self.behavior.sleep_delay =
            clamp(self.behavior.sleep_delay, 6.0, 300.0).max(self.behavior.idle_delay + 1.0);
        self.behavior.uppies_frequency = clamp(self.behavior.uppies_frequency, 0.0, 2.5);
        self.behavior.cursor_steal_frequency =
            clamp(self.behavior.cursor_steal_frequency, 0.0, 2.5);
        self.behavior.rice_idle_frequency = clamp(self.behavior.rice_idle_frequency, 0.0, 2.5);
        self.behavior.watching_frequency = clamp(self.behavior.watching_frequency, 0.0, 2.5);
        self.behavior.blink_frequency = clamp(self.behavior.blink_frequency, 0.2, 2.5);

        self.sound.master_volume = clamp(self.sound.master_volume, 0.0, 1.0);

        self.performance.fps_limit = snap_fps(self.performance.fps_limit);

        self
    }
}

/// Directory chosen by the project brief: `%APPDATA%/DeepSeekChanCursor/`.
pub fn settings_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata).join(SETTINGS_DIR_NAME);
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home).join(".config").join(SETTINGS_DIR_NAME);
    }
    std::env::temp_dir().join(SETTINGS_DIR_NAME)
}

pub fn settings_file(dir: &Path) -> PathBuf {
    dir.join(SETTINGS_FILE_NAME)
}

/// Migrate pre-versioned objects into the current schema version. Older files may
/// use flat keys; they are folded into the matching nested section before the
/// typed deserializer (which fills any missing field from defaults) sees them.
pub fn migrate_value(mut value: Value) -> Value {
    let Some(object) = value.as_object_mut() else {
        return value;
    };

    let version = object
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .unwrap_or(0);

    if version == 0 {
        let flat_pairs: [(&str, &str); 27] = [
            ("characterSize", "appearance"),
            ("opacity", "appearance"),
            ("followOffset", "appearance"),
            ("followDistance", "appearance"),
            ("monitorSelection", "appearance"),
            ("visualEffects", "appearance"),
            ("followSensitivity", "behavior"),
            ("acceleration", "behavior"),
            ("smoothing", "behavior"),
            ("walkSensitivity", "behavior"),
            ("runSensitivity", "behavior"),
            ("idleDelay", "behavior"),
            ("sleepDelay", "behavior"),
            ("cursorSteal", "behavior"),
            ("cursorStealDelay", "behavior"),
            ("uppiesFrequency", "behavior"),
            ("cursorStealFrequency", "behavior"),
            ("riceIdleFrequency", "behavior"),
            ("watchingFrequency", "behavior"),
            ("riceIdle", "behavior"),
            ("clickReactions", "behavior"),
            ("scrollReactions", "behavior"),
            ("blinkFrequency", "behavior"),
            ("secondaryAnimations", "behavior"),
            ("enabled", "general"),
            ("startWithWindows", "general"),
            ("launchMinimized", "general"),
        ];
        for (flat_key, section) in flat_pairs {
            if let Some(v) = object.remove(flat_key) {
                let section_entry = object
                    .entry(section.to_string())
                    .or_insert_with(|| json!({}));
                if let Some(section_object) = section_entry.as_object_mut() {
                    section_object.entry(flat_key.to_string()).or_insert(v);
                }
            }
        }
        // Legacy flat sound options kept their names, so only sound.enabled needed folding.
        if let Some(enabled) = object.remove("soundEnabled") {
            let section_entry = object
                .entry("sound".to_string())
                .or_insert_with(|| json!({}));
            if let Some(section_object) = section_entry.as_object_mut() {
                section_object
                    .entry("enabled".to_string())
                    .or_insert(enabled);
            }
        }
        object.insert("schemaVersion".to_string(), json!(SCHEMA_VERSION));
    }

    // Older builds exposed a cursor-steal toggle/threshold and a Rice bowl
    // toggle. Fold those choices into the shared 0–2.5 frequency sliders:
    // a disabled legacy feature becomes frequency 0 (off); enabled keeps 1×.
    if let Some(behavior) = object.get_mut("behavior").and_then(Value::as_object_mut) {
        if !behavior.contains_key("cursorStealFrequency")
            && behavior.get("cursorSteal").and_then(Value::as_bool) == Some(false)
        {
            behavior.insert("cursorStealFrequency".to_string(), json!(0.0));
        }
        if !behavior.contains_key("riceIdleFrequency")
            && behavior.get("riceIdle").and_then(Value::as_bool) == Some(false)
        {
            behavior.insert("riceIdleFrequency".to_string(), json!(0.0));
        }
        behavior.remove("cursorSteal");
        behavior.remove("cursorStealDelay");
        behavior.remove("riceIdle");
    }

    // Future schema versions are read best-effort: known fields are retained and
    // normalized, unknown fields are ignored, and the file is rewritten as current.
    object.insert("schemaVersion".to_string(), json!(SCHEMA_VERSION));
    value
}

#[derive(Debug)]
pub struct LoadedSettings {
    pub settings: Settings,
    pub first_run: bool,
    pub recovered_corrupt: bool,
}

pub fn load_settings(dir: &Path) -> LoadedSettings {
    let path = settings_file(dir);
    if !path.exists() {
        let settings = Settings::default();
        let _ = save_settings(dir, &settings);
        return LoadedSettings {
            settings,
            first_run: true,
            recovered_corrupt: false,
        };
    }

    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => {
            return recover_corrupt(dir, &path);
        }
    };

    let parsed: Result<Value, _> = serde_json::from_str(&raw);
    let value = match parsed {
        Ok(value) => migrate_value(value),
        Err(_) => return recover_corrupt(dir, &path),
    };

    match serde_json::from_value::<Settings>(value) {
        Ok(settings) => {
            let normalized = settings.normalized();
            LoadedSettings {
                settings: normalized,
                first_run: false,
                recovered_corrupt: false,
            }
        }
        Err(_) => recover_corrupt(dir, &path),
    }
}

fn recover_corrupt(dir: &Path, path: &Path) -> LoadedSettings {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let backup = dir.join(format!("settings.corrupt-{stamp}.json"));
    let _ = fs::rename(path, &backup);
    let settings = Settings::default();
    let _ = save_settings(dir, &settings);
    LoadedSettings {
        settings,
        first_run: false,
        recovered_corrupt: true,
    }
}

/// Write to a sibling temporary file, flush it to disk, then atomically replace
/// the real settings file so a crash can never leave a half-written document.
pub fn save_settings(dir: &Path, settings: &Settings) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("could not create settings folder: {e}"))?;
    let path = settings_file(dir);
    let temp = dir.join(format!("{SETTINGS_FILE_NAME}.tmp"));
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("could not serialize settings: {e}"))?;

    {
        let mut file = fs::File::create(&temp)
            .map_err(|e| format!("could not create temporary settings file: {e}"))?;
        file.write_all(json.as_bytes())
            .map_err(|e| format!("could not write temporary settings file: {e}"))?;
        file.write_all(b"\n")
            .map_err(|e| format!("could not finish temporary settings file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("could not flush temporary settings file: {e}"))?;
    }

    // MoveFileExW (used by std::fs::rename on Windows) replaces the destination.
    if let Err(first_error) = fs::rename(&temp, &path) {
        // Antivirus scanners can briefly hold the destination; one retry is enough.
        std::thread::sleep(std::time::Duration::from_millis(25));
        fs::rename(&temp, &path).map_err(|_| {
            let _ = fs::remove_file(&temp);
            format!("could not replace settings file: {first_error}")
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_DIR: AtomicU64 = AtomicU64::new(1);

    fn temp_dir() -> PathBuf {
        let id = NEXT_DIR.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "deepseekchan-cursor-settings-test-{}-{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn defaults_are_valid_and_conservative() {
        let settings = Settings::default().normalized();
        assert!(settings.general.enabled);
        assert!(settings.general.launch_minimized);
        assert!(!settings.sound.enabled);
        assert_eq!(settings.appearance.character_size, 132.0);
        assert_eq!(settings.appearance.follow_offset, FollowOffset::RightBelow);
        assert_eq!(settings.appearance.theme, ThemeMode::Light);
        assert_eq!(settings.performance.fps_limit, 60);
        assert_eq!(settings.behavior.sleep_delay, 15.0);
        assert_eq!(settings.behavior.uppies_frequency, 1.0);
        assert_eq!(settings.behavior.cursor_steal_frequency, 1.0);
        assert_eq!(settings.behavior.rice_idle_frequency, 1.0);
        assert_eq!(settings.behavior.watching_frequency, 1.0);
        assert_eq!(settings.schema_version, SCHEMA_VERSION);
    }

    #[test]
    fn older_files_without_idle_frequencies_enable_every_idle_animation() {
        let legacy: Settings = serde_json::from_value(json!({
            "schemaVersion": 1,
            "behavior": { "idleDelay": 6, "sleepDelay": 20 }
        }))
        .expect("settings without idle frequencies still deserialize");
        assert_eq!(legacy.behavior.uppies_frequency, 1.0);
        assert_eq!(legacy.behavior.cursor_steal_frequency, 1.0);
        assert_eq!(legacy.behavior.rice_idle_frequency, 1.0);
        assert_eq!(legacy.behavior.watching_frequency, 1.0);
    }

    #[test]
    fn older_files_without_theme_default_to_light_and_dark_serializes_lowercase() {
        let legacy: Settings = serde_json::from_value(json!({
            "schemaVersion": 1,
            "appearance": { "characterSize": 180 }
        }))
        .expect("settings without theme still deserialize");
        assert_eq!(legacy.appearance.theme, ThemeMode::Light);
        assert_eq!(legacy.appearance.character_size, 180.0);

        let mut dark = Settings::default();
        dark.appearance.theme = ThemeMode::Dark;
        let value = serde_json::to_value(dark).expect("settings serialize");
        assert_eq!(value["appearance"]["theme"], "dark");
    }

    #[test]
    fn normalization_clamps_and_repairs_invalid_values() {
        let mut settings = Settings::default();
        settings.appearance.character_size = 9999.0;
        settings.appearance.opacity = -3.0;
        settings.appearance.follow_distance = 1.0;
        settings.behavior.idle_delay = 20.0;
        settings.behavior.sleep_delay = 8.0;
        settings.behavior.uppies_frequency = 999.0;
        settings.behavior.cursor_steal_frequency = -1.0;
        settings.behavior.rice_idle_frequency = f32::NAN;
        settings.behavior.watching_frequency = -1.0;
        settings.behavior.blink_frequency = f32::NAN;
        settings.performance.fps_limit = 999;
        let normalized = settings.normalized();
        assert_eq!(normalized.appearance.character_size, 240.0);
        assert_eq!(normalized.appearance.opacity, 0.25);
        assert_eq!(normalized.appearance.follow_distance, 32.0);
        assert!(normalized.behavior.sleep_delay >= normalized.behavior.idle_delay + 1.0);
        assert_eq!(normalized.behavior.uppies_frequency, 2.5);
        assert_eq!(normalized.behavior.cursor_steal_frequency, 0.0);
        assert_eq!(normalized.behavior.rice_idle_frequency, 0.0);
        assert_eq!(normalized.behavior.watching_frequency, 0.0);
        assert_eq!(normalized.behavior.blink_frequency, 0.2);
        assert_eq!(normalized.performance.fps_limit, 120);
    }

    #[test]
    fn save_and_load_round_trip() {
        let dir = temp_dir();
        let mut settings = Settings::default();
        settings.appearance.character_size = 176.0;
        settings.appearance.follow_offset = FollowOffset::Behind;
        settings.appearance.theme = ThemeMode::Dark;
        settings.behavior.uppies_frequency = 1.5;
        settings.sound.enabled = true;
        settings.sound.master_volume = 0.7;
        save_settings(&dir, &settings).expect("save succeeds");
        let loaded = load_settings(&dir);
        assert!(!loaded.first_run);
        assert!(!loaded.recovered_corrupt);
        assert_eq!(loaded.settings, settings.normalized());
        let saved = fs::read_to_string(settings_file(&dir)).unwrap();
        assert!(saved.contains("\"theme\": \"dark\""));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_file_creates_defaults_and_marks_first_run() {
        let dir = temp_dir();
        let loaded = load_settings(&dir);
        assert!(loaded.first_run);
        assert!(settings_file(&dir).exists());
        assert_eq!(loaded.settings, Settings::default());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_json_is_backed_up_and_replaced_with_defaults() {
        let dir = temp_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(settings_file(&dir), "{ definitely not json").unwrap();
        let loaded = load_settings(&dir);
        assert!(loaded.recovered_corrupt);
        assert!(!loaded.first_run);
        let backup_exists = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| {
                let name = entry.file_name().to_string_lossy().to_string();
                name.starts_with("settings.corrupt-") && name.ends_with(".json")
            });
        assert!(
            backup_exists,
            "corrupt settings should be preserved as a backup"
        );
        assert_eq!(loaded.settings, Settings::default());
        let saved = fs::read_to_string(settings_file(&dir)).unwrap();
        assert!(saved.contains("\"schemaVersion\": 1"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn version_zero_flat_settings_migrate_into_sections() {
        let json = json!({
            "enabled": false,
            "characterSize": 200,
            "followOffset": "above",
            "sleepDelay": 40,
            "cursorSteal": false,
            "cursorStealDelay": 14,
            "riceIdle": false,
            "uppiesFrequency": 1.8,
            "soundEnabled": true,
            "unknownFutureKey": 123
        });
        let migrated = migrate_value(json);
        let settings: Settings = serde_json::from_value(migrated).unwrap();
        let settings = settings.normalized();
        assert_eq!(settings.schema_version, SCHEMA_VERSION);
        assert!(!settings.general.enabled);
        assert_eq!(settings.appearance.character_size, 200.0);
        assert_eq!(settings.appearance.follow_offset, FollowOffset::Above);
        assert_eq!(settings.behavior.sleep_delay, 40.0);
        assert_eq!(settings.behavior.uppies_frequency, 1.8);
        assert_eq!(settings.behavior.cursor_steal_frequency, 0.0);
        assert_eq!(settings.behavior.rice_idle_frequency, 0.0);
        assert!(settings.sound.enabled);
    }

    #[test]
    fn legacy_idle_toggles_fold_into_the_shared_frequency_sliders() {
        let mut settings = Settings::default();
        settings.behavior.uppies_frequency = 1.25;
        let mut value = serde_json::to_value(settings).unwrap();
        value["schemaVersion"] = json!(1);
        // Simulate a pre-frequency file: the new keys did not exist yet.
        let old_behavior = value["behavior"].as_object_mut().unwrap();
        old_behavior.remove("cursorStealFrequency");
        old_behavior.remove("riceIdleFrequency");
        value["behavior"]["riceIdle"] = json!(false);
        value["behavior"]["cursorSteal"] = json!(false);
        value["behavior"]["cursorStealDelay"] = json!(14.0);
        let migrated = migrate_value(value);
        assert!(migrated["behavior"].get("riceIdle").is_none());
        assert!(migrated["behavior"].get("cursorSteal").is_none());
        assert!(migrated["behavior"].get("cursorStealDelay").is_none());
        let migrated: Settings = serde_json::from_value(migrated).unwrap();
        assert_eq!(migrated.schema_version, SCHEMA_VERSION);
        assert_eq!(migrated.behavior.uppies_frequency, 1.25);
        assert_eq!(migrated.behavior.cursor_steal_frequency, 0.0);
        assert_eq!(migrated.behavior.rice_idle_frequency, 0.0);
    }

    #[test]
    fn explicit_frequencies_win_over_legacy_toggles() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["schemaVersion"] = json!(1);
        value["behavior"]["cursorSteal"] = json!(false);
        value["behavior"]["cursorStealFrequency"] = json!(2.1);
        value["behavior"]["riceIdle"] = json!(false);
        value["behavior"]["riceIdleFrequency"] = json!(0.75);
        let migrated: Settings = serde_json::from_value(migrate_value(value)).unwrap();
        assert_eq!(migrated.behavior.cursor_steal_frequency, 2.1);
        assert_eq!(migrated.behavior.rice_idle_frequency, 0.75);
    }

    #[test]
    fn unknown_enum_value_is_rejected_for_corrupt_recovery() {
        let dir = temp_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            settings_file(&dir),
            r#"{"schemaVersion":1,"appearance":{"followOffset":"notAPlace"}}"#,
        )
        .unwrap();
        let loaded = load_settings(&dir);
        assert!(loaded.recovered_corrupt);
        assert_eq!(loaded.settings, Settings::default());
        let _ = fs::remove_dir_all(&dir);
    }
}
