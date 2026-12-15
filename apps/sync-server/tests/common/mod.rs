use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
};
use tempfile::TempDir;

pub struct Server {
    pub base: String,
    pub dir: TempDir,
    child: Child,
}

impl Server {
    pub fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let (base, child) = Self::start(&dir, "127.0.0.1:0");
        Self { base, child, dir }
    }
    pub fn restart(&mut self) {
        let (_, child) = Self::start(&self.dir, self.base.strip_prefix("http://").unwrap());
        self.child = child;
    }

    fn start(dir: &TempDir, listen: &str) -> (String, Child) {
        let config = dir.path().join("sync.toml");
        std::fs::write(&config, "tokens = ['fixture-a', 'fixture-b']\n").unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_dashboard-sync"))
            .arg("--config")
            .arg(config)
            .env_remove("DASHBOARD_SYNC_TOKENS")
            .env("DASHBOARD_SYNC_LISTEN", listen)
            .env("DASHBOARD_SYNC_DATA_DIR", dir.path())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let addr = line.trim().strip_prefix("Listening on ").unwrap();
        (format!("http://{addr}"), child)
    }
    pub fn stop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
    }
}
