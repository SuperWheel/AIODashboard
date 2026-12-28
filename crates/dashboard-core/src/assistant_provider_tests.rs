use super::*;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

#[test]
fn regression_model_rejected_wire_code_and_message() {
    let code: ErrorCode = serde_json::from_str(r#""model_rejected""#).unwrap();
    assert_eq!(serde_json::json!(code), "model_rejected");
    assert_eq!(
        code.message(),
        "服务接受了密钥，但拒绝了这个模型的请求，可能是它背后的账号失效了。换一个模型试试。"
    );
}

#[derive(Default)]
struct Memory {
    settings: Mutex<Settings>,
    secrets: Mutex<HashMap<String, (String, Option<String>)>>,
    reads: AtomicUsize,
    log: Mutex<Vec<String>>,
}
impl SettingsStore for Memory {
    fn load(&self) -> CoreResult<Settings> {
        Ok(self.settings.lock().unwrap().clone())
    }
    fn save(&self, v: &Settings) -> CoreResult<()> {
        *self.settings.lock().unwrap() = v.clone();
        Ok(())
    }
}
impl SecretStore for Memory {
    fn put(&self, id: &str, v: &str, h: Option<&str>) -> CoreResult<()> {
        self.secrets
            .lock()
            .unwrap()
            .insert(id.into(), (v.into(), h.map(String::from)));
        Ok(())
    }
    fn get(&self, id: &str) -> CoreResult<Option<String>> {
        self.reads.fetch_add(1, Ordering::Relaxed);
        Ok(self.secrets.lock().unwrap().get(id).map(|x| x.0.clone()))
    }
    fn hint(&self, id: &str) -> CoreResult<SecretHint> {
        Ok(self
            .secrets
            .lock()
            .unwrap()
            .get(id)
            .map(|x| SecretHint {
                saved: true,
                hint: x.1.clone(),
            })
            .unwrap_or_default())
    }
    fn delete(&self, id: &str) -> CoreResult<()> {
        self.secrets.lock().unwrap().remove(id);
        Ok(())
    }
}
const KEY: &str = "sk-1234567890abcd";
fn setup() -> (Arc<Memory>, Providers) {
    let m = Arc::new(Memory::default());
    let log = m.clone();
    let p = Providers::new(
        m.clone(),
        m.clone(),
        Arc::new(move |id, action| {
            log.log.lock().unwrap().push(format!("{id} {action}"));
            Ok(())
        }),
    );
    (m, p)
}
fn draft() -> ServiceDraft {
    let mut model = ModelOption::new("model");
    model.manual = true;
    ServiceDraft {
        service_id: None,
        name: "同名".into(),
        preset: None,
        protocol: ApiProtocol::OpenaiCompletions,
        base_url: "https://example.org/v1".into(),
        key: Some(KEY.into()),
        models: vec![model],
        model: "model".into(),
    }
}
fn add(p: &Providers) -> String {
    p.save(draft()).unwrap().services.last().unwrap().id.clone()
}
#[test]
fn f1_urls() {
    use ApiProtocol::*;
    for bad in [
        "http://localhost",
        "https://a:b@x",
        "https://@x",
        "https://x?k",
        "https://x#k",
        "https://",
        "https:///x",
        "https://x\\y",
    ] {
        assert!(normalize(bad, OpenaiCompletions).is_err(), "{bad}");
    }
    assert_eq!(
        normalize(
            "https://EXAMPLE.org:443/v1/chat/completions/",
            OpenaiCompletions
        )
        .unwrap(),
        "https://example.org/v1"
    );
    for suffix in ["/v1", "/v1/messages/"] {
        assert_eq!(
            normalize(&format!("https://x{suffix}"), AnthropicMessages).unwrap(),
            "https://x"
        );
    }
}
#[test]
fn f2_binding() {
    let (_, p) = setup();
    let mut d = draft();
    d.service_id = Some(add(&p));
    d.key = None;
    d.protocol = ApiProtocol::AnthropicMessages;
    d.base_url = "https://example.org/other".into();
    assert!(p.save(d.clone()).unwrap().services[1].key_saved);
    for url in ["https://other.org", "https://example.org:8443"] {
        d.base_url = url.into();
        assert!(p.save(d.clone()).is_err())
    }
}
#[test]
fn f10_delete_and_audit() {
    let (m, p) = setup();
    let id = add(&p);
    p.choose(&id, true).unwrap();
    assert_eq!(p.delete(&id).unwrap().service_id, "official");
    assert!(p.delete("official").is_err());
    assert_eq!(p.launch().err(), Some(ErrorCode::NoKey));
    let log = m.log.lock().unwrap().join(" ");
    assert!(log.contains(&id) && !log.contains("example") && !log.contains("sk-"));
    assert!(!serde_json::to_string(&m.load().unwrap())
        .unwrap()
        .contains(KEY));
}
#[test]
fn f11_hints() {
    let (m, p) = setup();
    for n in [1, 4, 15, 16, 40] {
        p.set_key("official", Some(&"x".repeat(n))).unwrap();
        let reads = m.reads.load(Ordering::Relaxed);
        assert_eq!(
            p.hint("official").unwrap(),
            (n >= 16).then(|| "xxx••••••••••••xxxx".into())
        );
        assert!(p.settings().unwrap().services[0].key_saved);
        assert_eq!(reads, m.reads.load(Ordering::Relaxed));
    }
    p.set_key("official", None).unwrap();
    assert!(p.hint("official").unwrap().is_none())
}
#[test]
fn f13_step_down() {
    use ThinkingLevel::*;
    let (_, p) = setup();
    p.thinking(High).unwrap();
    let mut d = draft();
    d.models[0].thinking_levels = Some(vec![Max, Low]);
    let mut other = ModelOption::new("other");
    other.thinking_levels = Some(vec![High]);
    d.models.push(other);
    let id = p.save(d).unwrap().services[1].id.clone();
    assert_eq!(p.choose(&id, true).unwrap().thinking, Low);
    assert!(p.thinking(High).is_err());
    assert_eq!(p.model(&id, "other").unwrap().thinking, High);
}
#[test]
fn f14_notice() {
    let (_, p) = setup();
    let id = add(&p);
    assert_eq!(p.choose(&id, false).unwrap_err(), ErrorCode::NoticeRequired);
    p.choose(&id, true).unwrap();
    let mut d = draft();
    d.service_id = Some(id);
    d.base_url = "https://next.example.org".into();
    p.save(d).unwrap();
    assert_eq!(p.launch().err(), Some(ErrorCode::NoticeRequired));
}
#[test]
fn f18_models() {
    let (_, p) = setup();
    let mut d = draft();
    d.models.clear();
    assert!(p.save(d.clone()).is_err());
    d.models.push(ModelOption::new("other"));
    assert!(p.save(d).is_err());
    let mut d = draft();
    d.models[0].thinking_levels = Some(vec![ThinkingLevel::Low]);
    d.models[0].levels_by_user = true;
    let result = p.save(d).unwrap();
    let models = merge_models(
        &result.services[1].models,
        &[ModelOption::new("model"), ModelOption::new("removed")],
    );
    assert_eq!(models.len(), 1);
    assert!(models[0].levels_by_user && models[0].manual);
    assert_eq!(merge_models(&models, &[]), models);
}
#[test]
fn f21_preset() {
    let (m, p) = setup();
    let mut d = draft();
    d.preset = Some("invalid".into());
    assert!(p.save(d.clone()).is_err());
    d.preset = Some("openrouter".into());
    d.protocol = ApiProtocol::AnthropicMessages;
    let s = p.save(d).unwrap();
    let id = &s.services[1].id;
    assert_eq!(s.services[1].base_url, "https://openrouter.ai/api/v1");
    assert_eq!(s.services[1].protocol, Some(ApiProtocol::OpenaiCompletions));
    p.choose(id, true).unwrap();
    m.settings.lock().unwrap().services[0].preset = Some("kimi".into());
    assert!(!p.settings().unwrap().services[1].key_saved);
    assert!(p.launch().is_err());
    m.settings.lock().unwrap().services[0].preset = Some("removed".into());
    assert!(p.settings().unwrap().services[1].preset.is_none());
}
#[test]
fn f22_ids() {
    let (_, p) = setup();
    let a = add(&p);
    let b = add(&p);
    assert_ne!(a, b);
    assert!(valid_id(&a) && a.len() == 16);
    let mut d = draft();
    d.service_id = Some(a.clone());
    d.name = "改名".into();
    d.key = None;
    let s = p.save(d).unwrap();
    assert_eq!(s.services[1].id, a);
    assert!(s.services[1].key_saved)
}
#[test]
fn f23_invalidate_checks() {
    let (_, p) = setup();
    let mut d = draft();
    d.service_id = Some(add(&p));
    d.key = None;
    d.models[0].tools_ok = Some(true);
    d.base_url.push_str("/other");
    assert_eq!(
        p.save(d.clone()).unwrap().services[1].models[0].tools_ok,
        None
    );
    d.protocol = ApiProtocol::AnthropicMessages;
    assert_eq!(p.save(d).unwrap().services[1].models[0].tools_ok, None);
}
