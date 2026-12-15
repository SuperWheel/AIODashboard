//! 每连接一个请求。只接受明确长度的请求体，拒绝歧义分帧，代理端负责 TLS 和缓冲。
use dashboard_protocol::sync::ErrorBody;
use serde::Serialize;
use std::{
    io::{self, Read, Write},
    net::{Shutdown, TcpStream},
    time::Duration,
};

pub type Result<T> = std::result::Result<T, u16>;
pub struct Response {
    pub code: u16,
    pub mime: &'static str,
    pub data: Vec<u8>,
}
impl Response {
    pub fn json(value: &impl Serialize) -> Result<Self> {
        Ok(Self {
            code: 200,
            mime: "application/json",
            data: serde_json::to_vec(value).map_err(|_| 500u16)?,
        })
    }
    fn error(code: u16) -> Self {
        let error = match code {
            400 => "invalid_request",
            401 => "unauthorized",
            404 => "not_found",
            411 => "length_required",
            413 => "too_large",
            _ => "internal_error",
        };
        Self {
            code,
            mime: "application/json",
            data: serde_json::to_vec(&ErrorBody {
                error: error.into(),
            })
            .unwrap_or_default(),
        }
    }
}
pub struct Request<'a> {
    pub method: &'a str,
    pub target: &'a str,
    headers: &'a [httparse::Header<'a>],
    initial: &'a [u8],
    stream: &'a mut TcpStream,
}

impl Request<'_> {
    pub fn header(&self, name: &str) -> Result<Option<&str>> {
        let mut values = self
            .headers
            .iter()
            .filter(|h| h.name.eq_ignore_ascii_case(name));
        let value = values.next();
        if values.next().is_some() {
            return Err(400);
        }
        value
            .map(|h| std::str::from_utf8(h.value).map_err(|_| 400u16))
            .transpose()
    }
    pub fn body(&mut self, limit: usize) -> Result<Vec<u8>> {
        let size = self
            .header("Content-Length")?
            .ok_or(411u16)?
            .parse::<usize>()
            .map_err(|_| 400u16)?;
        if size > limit {
            return Err(413);
        }
        if self.header("Expect")? == Some("100-continue") {
            self.stream
                .write_all(b"HTTP/1.1 100 Continue\r\n\r\n")
                .map_err(|_| 400u16)?;
        }
        let mut body = vec![0; size];
        let n = size.min(self.initial.len());
        body[..n].copy_from_slice(&self.initial[..n]);
        self.stream.read_exact(&mut body[n..]).map_err(|_| 400u16)?;
        Ok(body)
    }
}

fn receive(
    stream: &mut TcpStream,
    route: impl FnOnce(Request<'_>) -> Result<Response>,
) -> Result<Response> {
    let mut buf = [0u8; 16384];
    let mut n = 0;
    loop {
        let read = stream.read(&mut buf[n..]).map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        n += read;
        let mut headers = [httparse::EMPTY_HEADER; 64];
        let mut req = httparse::Request::new(&mut headers);
        if let httparse::Status::Complete(offset) = req.parse(&buf[..n]).map_err(|_| 400u16)? {
            let request = Request {
                method: req.method.ok_or(400u16)?,
                target: req.path.ok_or(400u16)?,
                headers: req.headers,
                initial: &buf[offset..n],
                stream,
            };
            if request.header("Transfer-Encoding")?.is_some() {
                return Err(400);
            }
            return route(request);
        }
    }
}

pub fn serve(
    mut stream: TcpStream,
    route: impl FnOnce(Request<'_>) -> Result<Response>,
) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(15)))?;
    stream.set_write_timeout(Some(Duration::from_secs(15)))?;
    let mut head = false;
    let response = receive(&mut stream, |req| {
        head = req.method == "HEAD";
        route(req)
    })
    .unwrap_or_else(Response::error);
    let code = response.code;
    let reason = match code {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        411 => "Length Required",
        413 => "Payload Too Large",
        _ => "Internal Server Error",
    };
    write!(stream,"HTTP/1.1 {code} {reason}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: {}\r\n",response.mime)?;
    if code != 204 {
        write!(stream, "Content-Length: {}\r\n", response.data.len())?;
    }
    stream.write_all(b"\r\n")?;
    if !head {
        stream.write_all(&response.data)?;
    }
    stream.shutdown(Shutdown::Write)?;
    // 早拒时让已经在发送的客户端读到错误响应，避免直接关闭引发 RST。
    if code >= 400 {
        stream.set_read_timeout(Some(Duration::from_millis(300)))?;
        let _ = io::copy(&mut stream.take(11 * 1024 * 1024), &mut io::sink());
    }
    Ok(())
}
