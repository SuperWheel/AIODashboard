mod common;

use common::Server;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn request(s: &Server, method: &str, path: &str, token: &str) -> ureq::Request {
    let r = ureq::request(method, &format!("{}/v1/{path}", s.base));
    if token.is_empty() {
        r
    } else {
        r.set("Authorization", &format!("Bearer {token}"))
    }
}
fn status(r: Result<ureq::Response, ureq::Error>) -> u16 {
    match r {
        Ok(r) => r.status(),
        Err(ureq::Error::Status(n, _)) => n,
        Err(_) => panic!("transport failed"),
    }
}
fn body(r: ureq::Response) -> Value {
    serde_json::from_reader(r.into_reader()).unwrap()
}
fn op(id: &str) -> Value {
    json!({"op_id":id,"device_id":"dev_a","hlc":"1700000000000:00000:dev_a","entity_type":"future","entity_id":"new_a","patch":{"future":{"opaque":true}},"created_at":"2026-12-16T00:00:00Z"})
}
#[test]
fn anonymous_health_and_auth_for_every_data_route() {
    let s = Server::new();
    let health = body(request(&s, "GET", "health", "").call().unwrap());
    assert_eq!(health["protocol"], "sync.protocol/v1");
    assert!(health["version"].is_string());
    for (method, path) in [
        ("GET", "ops"),
        ("POST", "ops"),
        ("GET", "blobs/x"),
        ("PUT", "blobs/x"),
    ] {
        for token in ["", "wrong"] {
            assert_eq!(status(request(&s, method, path, token).call()), 401);
        }
    }
}
#[test]
fn idempotent_opaque_ops_paginate_within_space() {
    let mut s = Server::new();
    let send = |token: &str, ops: Value| {
        body(
            request(&s, "POST", "ops", token)
                .send_string(&json!({"ops":ops}).to_string())
                .unwrap(),
        )
    };
    let result = send("fixture-a", json!([op("1"), op("1"), op("2")]));
    assert_eq!(
        result["acks"],
        json!([{"op_id":"1","server_seq":1},{"op_id":"1","server_seq":1},{"op_id":"2","server_seq":2}])
    );
    assert_eq!(
        send("fixture-a", json!([op("2")]))["acks"][0]["server_seq"],
        2
    );
    let get = |path, token| body(request(&s, "GET", path, token).call().unwrap());
    let p = get("ops?after=0&limit=1", "fixture-a");
    assert_eq!(p["ops"].as_array().unwrap().len(), 1);
    assert_eq!(p["ops"][0]["patch"], op("1")["patch"]);
    assert_eq!(get("ops?after=1", "fixture-a")["ops"][0]["server_seq"], 2);
    assert_eq!(get("ops?after=0", "fixture-b")["ops"], json!([]));
    assert_eq!(
        send("fixture-b", json!([op("2")]))["acks"][0]["server_seq"],
        1
    );
    assert!(s.dir.path().join("sync.db").exists());
    s.stop();
    s.restart();
    assert_eq!(
        body(request(&s, "GET", "ops", "fixture-a").call().unwrap())["ops"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}
#[test]
fn rejects_oversized_and_malformed_ops_atomically() {
    let s = Server::new();
    let post = |b: &str| status(request(&s, "POST", "ops", "fixture-a").send_string(b));
    let mut bad = op("2");
    bad["patch"] = json!([]);
    assert_eq!(post(&json!({"ops":[op("1"),bad]}).to_string()), 400);
    bad["patch"] = json!({"long":"x".repeat(65536)});
    assert_eq!(post(&json!({"ops":[bad]}).to_string()), 413);
    assert_eq!(post(&"x".repeat(2 * 1024 * 1024 + 1)), 413);
    assert_eq!(
        body(request(&s, "GET", "ops", "fixture-a").call().unwrap())["ops"],
        json!([])
    );
}
#[test]
fn validates_images_and_isolates_files() {
    let s = Server::new();
    let gif =
        b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
    let path = format!("blobs/{:x}", Sha256::digest(gif));
    let put =
        |path: &str, bytes: &[u8]| status(request(&s, "PUT", path, "fixture-a").send_bytes(bytes));
    assert_eq!(put(&format!("blobs/{}", "0".repeat(64)), gif), 400);
    assert_eq!(put(&format!("blobs/{:x}", Sha256::digest(b"x")), b"x"), 400);
    assert_eq!(put(&path, &vec![0; 10 * 1024 * 1024 + 1]), 413);
    assert_eq!(put(&path, gif), 204);
    assert_eq!(status(request(&s, "GET", &path, "fixture-b").call()), 404);
    let res = request(&s, "GET", &path, "fixture-a").call().unwrap();
    assert_eq!(res.header("Content-Type"), Some("image/gif"));
    let mut bytes = vec![];
    res.into_reader().read_to_end(&mut bytes).unwrap();
    assert_eq!(&bytes, gif);
}

#[test]
fn default_and_max_page_lengths() {
    let s = Server::new();
    let ops: Vec<_> = (0..1001).map(|n| op(&n.to_string())).collect();
    assert_eq!(
        status(
            request(&s, "POST", "ops", "fixture-a").send_string(&json!({"ops":ops}).to_string())
        ),
        200
    );
    for (query, len) in [
        ("ops", 500),
        ("ops?limit=2000", 1000),
        ("ops?after=1000", 1),
    ] {
        let page = body(request(&s, "GET", query, "fixture-a").call().unwrap());
        assert_eq!(page["ops"].as_array().unwrap().len(), len);
    }
}
