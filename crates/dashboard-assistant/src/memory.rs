use crate::{engine::lock, *};
use dashboard_core::CoreResult;
use std::{collections::HashMap, sync::Mutex};

#[derive(Default)]
pub struct MemorySettings(Mutex<Settings>);
impl SettingsStore for MemorySettings {
    fn load(&self) -> CoreResult<Settings> {
        Ok(lock(&self.0).clone())
    }
    fn save(&self, s: &Settings) -> CoreResult<()> {
        *lock(&self.0) = s.clone();
        Ok(())
    }
}
#[derive(Default)]
pub struct MemorySecrets(Mutex<HashMap<String, (String, Option<String>)>>);
impl SecretStore for MemorySecrets {
    fn put(&self, id: &str, v: &str, h: Option<&str>) -> CoreResult<()> {
        lock(&self.0).insert(id.into(), (v.into(), h.map(String::from)));
        Ok(())
    }
    fn get(&self, id: &str) -> CoreResult<Option<String>> {
        Ok(lock(&self.0).get(id).map(|v| v.0.clone()))
    }
    fn hint(&self, id: &str) -> CoreResult<SecretHint> {
        Ok(lock(&self.0)
            .get(id)
            .map(|v| SecretHint {
                saved: true,
                hint: v.1.clone(),
            })
            .unwrap_or_default())
    }
    fn delete(&self, id: &str) -> CoreResult<()> {
        lock(&self.0).remove(id);
        Ok(())
    }
}
