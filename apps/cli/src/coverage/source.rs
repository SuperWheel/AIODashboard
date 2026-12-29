//! 021 源码扫描、serde 输入探测与 JSON 字段展开。
use super::{Inputs, Names, TABLE};
use serde::de::value::{Error, MapDeserializer, SeqDeserializer};
use serde::de::{self, DeserializeOwned, IntoDeserializer, Visitor};
use serde_json::Value;
use std::{cell::RefCell, fs, path::Path};

// 只分出标识符、带引号的字面量和标点，忽略注释及换行。
fn tokens(mut s: &str) -> Vec<&str> {
    let mut out = vec![];
    while let Some(c) = s.chars().next() {
        let n = if s.starts_with("//") {
            s.find('\n').unwrap_or(s.len())
        } else if s.starts_with("/*") {
            s.find("*/").map_or(s.len(), |i| i + 2)
        } else if c.is_whitespace() {
            c.len_utf8()
        } else {
            let len = if matches!(c, '"' | '\'' | '`') {
                let mut escape = false;
                s[1..]
                    .find(|ch| {
                        let end = !escape && ch == c;
                        escape = !escape && ch == '\\';
                        end
                    })
                    .map_or(1, |i| i + 2)
            } else if c.is_alphanumeric() || matches!(c, '_' | '$') {
                s.find(|ch: char| !ch.is_alphanumeric() && !matches!(ch, '_' | '$'))
                    .unwrap_or(s.len())
            } else {
                c.len_utf8()
            };
            out.push(&s[..len]);
            len
        };
        s = &s[n..];
    }
    out
}

// 在配平的括号后继续，泛型里的函数类型 => 不关闭尖括号。
fn after(t: &[&str], start: usize, close: &str) -> usize {
    let mut depth = 1;
    for i in start + 1..t.len() {
        depth += usize::from(t[i] == t[start]);
        depth -= usize::from(t[i] == close && !(close == ">" && t[i - 1] == "="));
        if depth == 0 {
            return i + 1;
        }
    }
    panic!("未配平的 {}，请检查源码或 {TABLE} 的扫描器", t[start])
}

pub(super) fn calls(src: &str, file: &str, data: &mut Inputs) {
    if !src.contains("invoke") {
        return;
    }
    let t = tokens(src);
    for i in (0..t.len()).filter(|&i| t[i] == "invoke") {
        let mut j = i + 1;
        if t.get(j) == Some(&"<") {
            j = after(&t, j, ">");
        }
        match &t[j..] {
            ["(", s, "," | ")", ..] if s.starts_with(['"', '\'']) && s.len() >= 2 => {
                data.calls.insert(s[1..s.len() - 1].into(), file.into());
            }
            ["(", ..] => data.dynamic.push(file.into()),
            _ => {}
        }
    }
}

pub(super) fn scan(dir: &Path, data: &mut Inputs) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_str().unwrap();
        if name == "fake" || name.starts_with("demo") || name.contains(".test.") {
            continue;
        }
        if path.is_dir() {
            scan(&path, data);
        } else if name.ends_with(".ts") || name.ends_with(".tsx") {
            let src = fs::read_to_string(&path).unwrap();
            calls(&src, path.to_str().unwrap(), data);
        }
    }
}

pub(super) fn handlers(src: &str) -> Names {
    let t = tokens(src);
    let mut names = Names::new();
    let marker = ["generate_handler", "!", "["];
    for begin in (0..t.len()).filter(|&i| t[i..].starts_with(&marker)) {
        let mut i = begin + marker.len();
        while t[i] != "]" {
            if t[i] == "#" {
                i = after(&t, i + 1, "]");
                continue;
            }
            let n = t[i..].iter().position(|w| matches!(*w, "," | "]")).unwrap();
            names.insert(t[i..i + n].concat());
            i += n + usize::from(t[i + n] == ",");
        }
    }
    names
}

pub(super) fn members(src: &str, name: &str) -> Names {
    let t = tokens(src);
    let mut i = t.windows(2).position(|w| w == [name, "{"]).expect(name) + 2;
    let mut names = Names::new();
    while t[i] != "}" {
        match t[i] {
            "{" => i = after(&t, i, "}"),
            "[" => i = after(&t, i, "]"),
            ":" if t[i - 1] != ":" && t[i + 1] != ":" => {
                names.insert(t[i - 1 - usize::from(t[i - 1] == "?")].into());
                i += 1;
            }
            _ => i += 1,
        }
    }
    assert!(!names.is_empty(), "请检查 {TABLE}，未取到 {name} 字段");
    names
}

fn join(prefix: &str, key: &str) -> String {
    format!("{prefix}.{key}").trim_start_matches('.').to_owned()
}

// 给每个字段提供样本值，让 serde 走完所有键，包括自定义反序列化。
// Option 总取 Some，数组取一项。输入记录访问路径，领域实体再序列化以取得真实输出名。
type Keys = &'static [&'static str];
type Result<T> = std::result::Result<T, Error>;
struct Probe<'a> {
    out: &'a RefCell<Names>,
    path: String,
}
impl<'de> IntoDeserializer<'de, Error> for Probe<'_> {
    type Deserializer = Self;
    fn into_deserializer(self) -> Self {
        self
    }
}
impl<'de> de::Deserializer<'de> for Probe<'_> {
    type Error = Error;
    fn deserialize_struct<V: Visitor<'de>>(self, _: &str, keys: Keys, v: V) -> Result<V::Value> {
        let prefix = self.path;
        let depth = prefix.matches('.').count();
        assert!(depth < 16, "{TABLE} 探测路径过深：{prefix}");
        let pairs = keys.iter().filter_map(|&key| {
            let mut path = String::new();
            for c in key.chars() {
                if c.is_ascii_uppercase() {
                    path.push('_');
                }
                path.push(c.to_ascii_lowercase());
            }
            let path = join(&prefix, &path);
            let out = self.out;
            // 同一字段的 snake_case 和 camelCase 只交给 Visitor 一次。
            let fresh = out.borrow_mut().insert(path.clone());
            fresh.then_some((key, Probe { out, path }))
        });
        v.visit_map(MapDeserializer::new(pairs))
    }
    fn deserialize_enum<V: Visitor<'de>>(self, _: &str, variants: Keys, v: V) -> Result<V::Value> {
        let path = self.path;
        let choices = variants.iter().map(|name| format!("{path}={name}"));
        self.out.borrow_mut().extend(choices);
        v.visit_enum(variants[0].into_deserializer())
    }
    fn deserialize_option<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_some(self)
    }
    fn deserialize_seq<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_seq(SeqDeserializer::new(std::iter::once(self)))
    }
    fn deserialize_bool<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_bool(true)
    }
    fn deserialize_str<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_str("2026-01-01T00:00:00Z")
    }
    fn deserialize_string<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        self.deserialize_str(v)
    }
    fn deserialize_any<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_i64(1)
    }
    serde::forward_to_deserialize_any! {
        i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char bytes byte_buf
        unit unit_struct newtype_struct tuple tuple_struct map identifier ignored_any
    }
}

fn sample<T: DeserializeOwned>() -> (T, Names) {
    let out = RefCell::default();
    let path = String::new();
    let probe = Probe { out: &out, path };
    let name = std::any::type_name::<T>();
    let item = T::deserialize(probe).unwrap_or_else(|e| panic!("{TABLE} 探测 {name} 失败：{e}"));
    (item, out.into_inner())
}
pub(super) fn fields<T: DeserializeOwned>() -> Names {
    sample::<T>().1
}
pub(super) fn entity<T: DeserializeOwned + serde::Serialize>() -> Names {
    paths(&serde_json::to_value(sample::<T>().0).unwrap(), false)
}

// JSON Schema 取 properties/items，实体样本直接按对象和数组展开。
pub(super) fn paths(node: &Value, schema: bool) -> Names {
    let mut out = Names::new();
    let mut pending = vec![(String::new(), node)];
    while let Some((path, v)) = pending.pop() {
        let child = if schema { v.get("items") } else { v.get(0) };
        let node = child.unwrap_or(v);
        let mut fields = node;
        if schema {
            let choices = node["enum"].as_array().into_iter().flatten();
            for item in choices.filter_map(Value::as_str) {
                out.insert(format!("{path}={item}"));
            }
            fields = &node["properties"];
        }
        for (k, child) in fields.as_object().into_iter().flatten() {
            let key = join(&path, k);
            pending.push((key.clone(), child));
            out.insert(key);
        }
    }
    out
}
