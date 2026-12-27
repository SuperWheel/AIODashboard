use crate::{engine::lock, *};
use std::{
    fs,
    path::Component,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
};

pub struct LazyEngine {
    resolve: Mutex<Box<dyn Fn() -> Result<RuntimePaths, EngineError> + Send>>,
    engine: OnceLock<DshEngine>,
    generation: AtomicU64,
}
impl LazyEngine {
    pub fn new(resolve: impl Fn() -> Result<RuntimePaths, EngineError> + Send + 'static) -> Self {
        Self {
            resolve: Mutex::new(Box::new(resolve)),
            engine: OnceLock::new(),
            generation: AtomicU64::new(0),
        }
    }
    fn get(&self) -> Result<&DshEngine, EngineError> {
        if let Some(engine) = self.engine.get() {
            return Ok(engine);
        }
        let generation = self.generation.load(Ordering::SeqCst);
        let check = || {
            if generation == self.generation.load(Ordering::SeqCst) {
                Ok(())
            } else {
                Err(EngineError::Stopped)
            }
        };
        let resolve = lock(&self.resolve);
        check()?;
        if let Some(engine) = self.engine.get() {
            return Ok(engine);
        }
        let paths = resolve();
        check()?;
        let paths = paths.map_err(|_| EngineError::Missing)?;
        clean(&paths).map_err(|_| EngineError::Missing)?;
        let engine = self.engine.get_or_init(|| DshEngine::new(paths));
        check()?;
        Ok(engine)
    }
}
fn clean(paths: &RuntimePaths) -> Result<(), EngineError> {
    let dir = &paths.state_dir;
    if !dir.is_absolute()
        || dir.components().any(|part| part == Component::ParentDir)
        || dir.symlink_metadata()?.file_type().is_symlink()
        || !dir.is_dir()
    {
        return Err(EngineError::Missing);
    }
    let root = dir.canonicalize()?;
    if root.parent().is_none()
        || [&paths.node, &paths.engine_dir]
            .into_iter()
            .chain(paths.lib_dir.as_ref())
            .any(|p| p.starts_with(dir) || p.canonicalize().is_ok_and(|p| p.starts_with(&root)))
    {
        return Err(EngineError::Missing);
    }
    for item in fs::read_dir(&root)? {
        let item = item?;
        if item.file_type()?.is_dir() {
            fs::remove_dir_all(item.path())?
        } else {
            fs::remove_file(item.path())?
        }
    }
    Ok(())
}
impl Engine for LazyEngine {
    fn warm(&self, s: &LaunchSpec) -> Result<(), EngineError> {
        self.get()?.warm(s)
    }
    fn turn(
        &self,
        s: &LaunchSpec,
        session: &EngineSession,
        prompt: &str,
        h: &mut dyn TurnHandler,
    ) -> Result<(), EngineError> {
        self.get()?.turn(s, session, prompt, h)
    }
    fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Some(e) = self.engine.get() {
            e.cancel()
        }
    }
    fn shutdown(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Some(e) = self.engine.get() {
            e.shutdown()
        }
    }
    fn forget(&self, id: &str) {
        if let Some(e) = self.engine.get() {
            e.forget(id)
        }
    }
}

#[test]
fn only_clean_state_once_after_resolution() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("state");
    let keep = tmp.path().join("providers.json");
    fs::write(&keep, "keep").unwrap();
    fs::create_dir_all(dir.join("old")).unwrap();
    let paths = RuntimePaths {
        node: tmp.path().join("node"),
        lib_dir: None,
        engine_dir: tmp.path().join("engine"),
        state_dir: dir.clone(),
    };
    for bad in [
        "".into(),
        "/".into(),
        keep.clone(),
        dir.join(".."),
        tmp.path().into(),
    ] {
        assert!(clean(&RuntimePaths {
            state_dir: bad,
            ..paths.clone()
        })
        .is_err())
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(tmp.path(), dir.join("link")).unwrap();
    let once = std::sync::atomic::AtomicBool::new(false);
    let engine = LazyEngine::new(move || {
        if once.swap(true, std::sync::atomic::Ordering::SeqCst) {
            Ok(paths.clone())
        } else {
            Err(EngineError::Missing)
        }
    });
    engine.cancel();
    assert!(matches!(engine.get(), Err(EngineError::Missing)));
    assert!(dir.join("old").exists());
    engine.get().unwrap();
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    fs::write(dir.join("new"), "").unwrap();
    engine.get().unwrap();
    assert!(dir.join("new").exists() && keep.exists());
}
