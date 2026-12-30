//! TPH1 binary framed protocol codec (20-byte LE header + CRC-32C Castagnoli)
//! plus a small, strict, zero-dependency JSON parser/writer for control payloads.

#![allow(dead_code)]

use std::collections::BTreeMap;

pub const TPH1_MAGIC: u32 = 0x5450_4831; // "TPH1" LE bytes: 31 48 50 54
pub const TPH1_VERSION: u8 = 1;
pub const HEADER_SIZE: usize = 20;

pub const FLAG_RESPONSE: u16 = 0x0001;
pub const FLAG_END_STREAM: u16 = 0x0002;
pub const ALLOWED_FLAGS_MASK: u16 = FLAG_RESPONSE | FLAG_END_STREAM;

pub const MAX_CONTROL_PAYLOAD: usize = 256 * 1024;
pub const MAX_SPAWN_PAYLOAD: usize = 128 * 1024;
pub const MAX_DATA_PAYLOAD: usize = 64 * 1024;
pub const MAX_FRAME_PAYLOAD: usize = 1024 * 1024;

// Message opcodes
pub const MSG_HELLO: u8 = 0x01;
pub const MSG_SPAWN: u8 = 0x02;
pub const MSG_LIST: u8 = 0x03;
pub const MSG_ATTACH: u8 = 0x04;
pub const MSG_DETACH: u8 = 0x05;
pub const MSG_RESIZE: u8 = 0x06;
pub const MSG_WRITE: u8 = 0x07;
pub const MSG_REPLAY: u8 = 0x08;
pub const MSG_ACK: u8 = 0x09;
pub const MSG_CLOSE: u8 = 0x0A;
pub const MSG_SHUTDOWN: u8 = 0x0B;
pub const MSG_PING: u8 = 0x0C;
pub const MSG_SET_POLICY: u8 = 0x0D;

pub const MSG_HELLO_ACK: u8 = 0x81;
pub const MSG_SPAWN_OK: u8 = 0x82;
pub const MSG_LIST_OK: u8 = 0x83;
pub const MSG_ATTACH_READY: u8 = 0x84;
pub const MSG_CLOSE_OK: u8 = 0x8A;
pub const MSG_SHUTDOWN_ACK: u8 = 0x8B;
pub const MSG_PONG: u8 = 0x8C;

pub const MSG_DATA_OUT: u8 = 0x90;
pub const MSG_REPLAY_CHUNK: u8 = 0x91;
pub const MSG_SESSION_EXIT: u8 = 0x92;
pub const MSG_ERROR: u8 = 0x9F;

pub fn is_valid_opcode(op: u8) -> bool {
    matches!(
        op,
        MSG_HELLO
            | MSG_SPAWN
            | MSG_LIST
            | MSG_ATTACH
            | MSG_DETACH
            | MSG_RESIZE
            | MSG_WRITE
            | MSG_REPLAY
            | MSG_ACK
            | MSG_CLOSE
            | MSG_SHUTDOWN
            | MSG_PING
            | MSG_SET_POLICY
            | MSG_HELLO_ACK
            | MSG_SPAWN_OK
            | MSG_LIST_OK
            | MSG_ATTACH_READY
            | MSG_CLOSE_OK
            | MSG_SHUTDOWN_ACK
            | MSG_PONG
            | MSG_DATA_OUT
            | MSG_REPLAY_CHUNK
            | MSG_SESSION_EXIT
            | MSG_ERROR
    )
}

pub fn max_payload_for_opcode(op: u8) -> usize {
    match op {
        MSG_SPAWN => MAX_SPAWN_PAYLOAD,
        MSG_DATA_OUT | MSG_REPLAY_CHUNK | MSG_WRITE => MAX_DATA_PAYLOAD + 256,
        _ => MAX_CONTROL_PAYLOAD,
    }
}

/// CRC-32C (Castagnoli, reflected polynomial 0x82F63B78).
pub fn crc32c(header16: &[u8], payload: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in header16.iter().chain(payload.iter()) {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0x82F6_3B78 & mask);
        }
    }
    !crc
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub msg_type: u8,
    pub flags: u16,
    pub request_id: u32,
    pub payload: Vec<u8>,
}

impl Frame {
    pub fn encode(&self) -> Result<Vec<u8>, String> {
        if !is_valid_opcode(self.msg_type) {
            return Err(format!("invalid opcode 0x{:02x}", self.msg_type));
        }
        if self.flags & !ALLOWED_FLAGS_MASK != 0 {
            return Err(format!("reserved flags set: 0x{:04x}", self.flags));
        }
        let max_len = max_payload_for_opcode(self.msg_type).min(MAX_FRAME_PAYLOAD);
        if self.payload.len() > max_len {
            return Err(format!(
                "payload {} exceeds limit {} for opcode 0x{:02x}",
                self.payload.len(),
                max_len,
                self.msg_type
            ));
        }

        let mut buf = Vec::with_capacity(HEADER_SIZE + self.payload.len());
        buf.extend_from_slice(&TPH1_MAGIC.to_le_bytes());
        buf.push(TPH1_VERSION);
        buf.push(self.msg_type);
        buf.extend_from_slice(&self.flags.to_le_bytes());
        buf.extend_from_slice(&self.request_id.to_le_bytes());
        buf.extend_from_slice(&(self.payload.len() as u32).to_le_bytes());
        let crc = crc32c(&buf[0..16], &self.payload);
        buf.extend_from_slice(&crc.to_le_bytes());
        buf.extend_from_slice(&self.payload);
        Ok(buf)
    }
}

pub struct FrameDecoder {
    buf: Vec<u8>,
}

impl FrameDecoder {
    pub fn new() -> Self {
        Self { buf: Vec::new() }
    }

    pub fn push(&mut self, chunk: &[u8]) {
        self.buf.extend_from_slice(chunk);
    }

    pub fn next_frame(&mut self) -> Result<Option<Frame>, String> {
        if self.buf.len() < HEADER_SIZE {
            return Ok(None);
        }
        let magic = u32::from_le_bytes([self.buf[0], self.buf[1], self.buf[2], self.buf[3]]);
        if magic != TPH1_MAGIC {
            return Err(format!("bad magic: 0x{magic:08x}"));
        }
        let version = self.buf[4];
        if version != TPH1_VERSION {
            return Err(format!("unsupported version: {version}"));
        }
        let msg_type = self.buf[5];
        if !is_valid_opcode(msg_type) {
            return Err(format!("unknown opcode: 0x{msg_type:02x}"));
        }
        let flags = u16::from_le_bytes([self.buf[6], self.buf[7]]);
        if flags & !ALLOWED_FLAGS_MASK != 0 {
            return Err(format!("reserved flags set: 0x{flags:04x}"));
        }
        let request_id =
            u32::from_le_bytes([self.buf[8], self.buf[9], self.buf[10], self.buf[11]]);
        let payload_len =
            u32::from_le_bytes([self.buf[12], self.buf[13], self.buf[14], self.buf[15]]) as usize;
        let max_len = max_payload_for_opcode(msg_type).min(MAX_FRAME_PAYLOAD);
        if payload_len > max_len || payload_len > MAX_FRAME_PAYLOAD {
            return Err(format!(
                "frame payload {payload_len} exceeds max {max_len} for opcode 0x{msg_type:02x}"
            ));
        }

        let total = HEADER_SIZE + payload_len;
        if self.buf.len() < total {
            return Ok(None);
        }

        let expected_crc =
            u32::from_le_bytes([self.buf[16], self.buf[17], self.buf[18], self.buf[19]]);
        let actual_crc = crc32c(&self.buf[0..16], &self.buf[HEADER_SIZE..total]);
        if expected_crc != actual_crc {
            return Err(format!(
                "crc32c mismatch: expected 0x{expected_crc:08x}, got 0x{actual_crc:08x}"
            ));
        }

        let payload = self.buf[HEADER_SIZE..total].to_vec();
        self.buf.drain(..total);
        Ok(Some(Frame {
            msg_type,
            flags,
            request_id,
            payload,
        }))
    }
}

pub fn encode_data_out(session_id: &str, seq: u64, raw: &[u8]) -> Result<Vec<u8>, String> {
    let sid_bytes = session_id.as_bytes();
    if sid_bytes.is_empty() || sid_bytes.len() > 128 {
        return Err("invalid session_id length".to_string());
    }
    let mut payload = Vec::with_capacity(1 + sid_bytes.len() + 8 + raw.len());
    payload.push(sid_bytes.len() as u8);
    payload.extend_from_slice(sid_bytes);
    payload.extend_from_slice(&seq.to_le_bytes());
    payload.extend_from_slice(raw);
    Frame {
        msg_type: MSG_DATA_OUT,
        flags: 0,
        request_id: 0,
        payload,
    }
    .encode()
}

pub fn encode_replay_chunk(
    request_id: u32,
    session_id: &str,
    seq_start: u64,
    seq_end: u64,
    raw: &[u8],
    is_final: bool,
) -> Result<Vec<u8>, String> {
    let sid_bytes = session_id.as_bytes();
    if sid_bytes.is_empty() || sid_bytes.len() > 128 {
        return Err("invalid session_id length".to_string());
    }
    let mut payload = Vec::with_capacity(1 + sid_bytes.len() + 16 + raw.len());
    payload.push(sid_bytes.len() as u8);
    payload.extend_from_slice(sid_bytes);
    payload.extend_from_slice(&seq_start.to_le_bytes());
    payload.extend_from_slice(&seq_end.to_le_bytes());
    payload.extend_from_slice(raw);
    Frame {
        msg_type: MSG_REPLAY_CHUNK,
        flags: if is_final { FLAG_END_STREAM } else { 0 },
        request_id,
        payload,
    }
    .encode()
}

pub fn decode_sid_prefix(payload: &[u8]) -> Result<(&str, &[u8]), String> {
    if payload.is_empty() {
        return Err("empty binary payload".to_string());
    }
    let sid_len = payload[0] as usize;
    if sid_len == 0 || sid_len > 128 || payload.len() < 1 + sid_len {
        return Err("invalid sid prefix".to_string());
    }
    let sid = std::str::from_utf8(&payload[1..1 + sid_len])
        .map_err(|_| "invalid utf-8 in sessionId".to_string())?;
    Ok((sid, &payload[1 + sid_len..]))
}

// ============================================================================
// Minimal zero-dependency JSON value, parser, and serializer
// ============================================================================

#[derive(Debug, Clone, PartialEq)]
pub enum JsonValue {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<JsonValue>),
    Object(BTreeMap<String, JsonValue>),
}

impl JsonValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            JsonValue::String(s) => Some(s.as_str()),
            _ => None,
        }
    }
    pub fn as_bool(&self) -> Option<bool> {
        match self {
            JsonValue::Bool(b) => Some(*b),
            _ => None,
        }
    }
    pub fn as_u64(&self) -> Option<u64> {
        match self {
            JsonValue::Number(n) if *n >= 0.0 && n.is_finite() => Some(*n as u64),
            _ => None,
        }
    }
    pub fn as_i64(&self) -> Option<i64> {
        match self {
            JsonValue::Number(n) if n.is_finite() => Some(*n as i64),
            _ => None,
        }
    }
    pub fn as_array(&self) -> Option<&[JsonValue]> {
        match self {
            JsonValue::Array(a) => Some(a.as_slice()),
            _ => None,
        }
    }
    pub fn as_object(&self) -> Option<&BTreeMap<String, JsonValue>> {
        match self {
            JsonValue::Object(m) => Some(m),
            _ => None,
        }
    }
    pub fn get(&self, key: &str) -> Option<&JsonValue> {
        self.as_object().and_then(|m| m.get(key))
    }

    pub fn to_json_string(&self) -> String {
        let mut out = String::new();
        self.write_to(&mut out);
        out
    }

    fn write_to(&self, out: &mut String) {
        match self {
            JsonValue::Null => out.push_str("null"),
            JsonValue::Bool(true) => out.push_str("true"),
            JsonValue::Bool(false) => out.push_str("false"),
            JsonValue::Number(n) => {
                if !n.is_finite() {
                    out.push_str("null");
                } else if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
                    out.push_str(&format!("{}", *n as i64));
                } else {
                    out.push_str(&format!("{n}"));
                }
            }
            JsonValue::String(s) => write_json_string(s, out),
            JsonValue::Array(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write_to(out);
                }
                out.push(']');
            }
            JsonValue::Object(map) => {
                out.push('{');
                for (i, (k, v)) in map.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_json_string(k, out);
                    out.push(':');
                    v.write_to(out);
                }
                out.push('}');
            }
        }
    }
}

pub fn write_json_string(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\x08' => out.push_str("\\b"),
            '\x0c' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
}

impl<'a> JsonParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            bytes: input.as_bytes(),
            pos: 0,
            depth: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\r' | b'\n' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn next(&mut self) -> Option<u8> {
        let b = self.bytes.get(self.pos).copied()?;
        self.pos += 1;
        Some(b)
    }

    fn parse_value(&mut self) -> Result<JsonValue, String> {
        self.skip_ws();
        self.depth += 1;
        if self.depth > 32 {
            return Err("json nesting too deep".to_string());
        }
        let val = match self.peek() {
            Some(b'n') => {
                self.expect_bytes(b"null")?;
                JsonValue::Null
            }
            Some(b't') => {
                self.expect_bytes(b"true")?;
                JsonValue::Bool(true)
            }
            Some(b'f') => {
                self.expect_bytes(b"false")?;
                JsonValue::Bool(false)
            }
            Some(b'"') => JsonValue::String(self.parse_string()?),
            Some(b'[') => self.parse_array()?,
            Some(b'{') => self.parse_object()?,
            Some(b'-') | Some(b'0'..=b'9') => self.parse_number()?,
            other => return Err(format!("unexpected byte in json: {other:?}")),
        };
        self.depth -= 1;
        Ok(val)
    }

    fn expect_bytes(&mut self, expected: &[u8]) -> Result<(), String> {
        if self.bytes[self.pos..].starts_with(expected) {
            self.pos += expected.len();
            Ok(())
        } else {
            Err("invalid literal in json".to_string())
        }
    }

    fn parse_hex4(&mut self) -> Result<u16, String> {
        if self.pos + 4 > self.bytes.len() {
            return Err("truncated unicode escape".to_string());
        }
        let s = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4])
            .map_err(|_| "invalid unicode escape".to_string())?;
        let val = u16::from_str_radix(s, 16).map_err(|_| "invalid hex in unicode escape".to_string())?;
        self.pos += 4;
        Ok(val)
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.next() != Some(b'"') {
            return Err("expected '\"'".to_string());
        }
        let mut out = String::new();
        while let Some(b) = self.next() {
            match b {
                b'"' => return Ok(out),
                b'\\' => match self.next() {
                    Some(b'"') => out.push('"'),
                    Some(b'\\') => out.push('\\'),
                    Some(b'/') => out.push('/'),
                    Some(b'b') => out.push('\x08'),
                    Some(b'f') => out.push('\x0c'),
                    Some(b'n') => out.push('\n'),
                    Some(b'r') => out.push('\r'),
                    Some(b't') => out.push('\t'),
                    Some(b'u') => {
                        let code = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&code) {
                            if self.next() != Some(b'\\') || self.next() != Some(b'u') {
                                return Err("missing low surrogate".to_string());
                            }
                            let low = self.parse_hex4()?;
                            if !(0xDC00..=0xDFFF).contains(&low) {
                                return Err("invalid low surrogate".to_string());
                            }
                            let cp = 0x10000
                                + (((code - 0xD800) as u32) << 10)
                                + ((low - 0xDC00) as u32);
                            out.push(char::from_u32(cp).ok_or("invalid codepoint")?);
                        } else {
                            out.push(char::from_u32(code as u32).ok_or("invalid bmp char")?);
                        }
                    }
                    _ => return Err("invalid escape sequence".to_string()),
                },
                c if c < 0x20 => return Err("unescaped control char in json string".to_string()),
                c if c < 0x80 => out.push(c as char),
                _ => {
                    // Multi-byte UTF-8 sequence starting at self.pos - 1
                    let start = self.pos - 1;
                    let width = if (b & 0xE0) == 0xC0 {
                        2
                    } else if (b & 0xF0) == 0xE0 {
                        3
                    } else if (b & 0xF8) == 0xF0 {
                        4
                    } else {
                        return Err("invalid utf-8 lead byte".to_string());
                    };
                    let end = start + width;
                    if end > self.bytes.len() {
                        return Err("truncated utf-8 in json string".to_string());
                    }
                    let slice = std::str::from_utf8(&self.bytes[start..end])
                        .map_err(|_| "invalid utf-8 in json string".to_string())?;
                    out.push_str(slice);
                    self.pos = end;
                }
            }
        }
        Err("unterminated json string".to_string())
    }

    fn parse_number(&mut self) -> Result<JsonValue, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        while let Some(b'0'..=b'9') = self.peek() {
            self.pos += 1;
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            while let Some(b'0'..=b'9') = self.peek() {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e') | Some(b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+') | Some(b'-')) {
                self.pos += 1;
            }
            while let Some(b'0'..=b'9') = self.peek() {
                self.pos += 1;
            }
        }
        let s = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "invalid number".to_string())?;
        let n = s.parse::<f64>().map_err(|_| format!("invalid number '{s}'"))?;
        Ok(JsonValue::Number(n))
    }

    fn parse_array(&mut self) -> Result<JsonValue, String> {
        self.next(); // '['
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(JsonValue::Array(items));
        }
        loop {
            items.push(self.parse_value()?);
            self.skip_ws();
            match self.next() {
                Some(b',') => continue,
                Some(b']') => return Ok(JsonValue::Array(items)),
                _ => return Err("expected ',' or ']'".to_string()),
            }
        }
    }

    fn parse_object(&mut self) -> Result<JsonValue, String> {
        self.next(); // '{'
        let mut map = BTreeMap::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(JsonValue::Object(map));
        }
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            self.skip_ws();
            if self.next() != Some(b':') {
                return Err("expected ':' in json object".to_string());
            }
            let value = self.parse_value()?;
            map.insert(key, value);
            self.skip_ws();
            match self.next() {
                Some(b',') => continue,
                Some(b'}') => return Ok(JsonValue::Object(map)),
                _ => return Err("expected ',' or '}'".to_string()),
            }
        }
    }
}

pub fn parse_json(input: &str) -> Result<JsonValue, String> {
    let mut p = JsonParser::new(input);
    let val = p.parse_value()?;
    p.skip_ws();
    if p.pos != p.bytes.len() {
        return Err("trailing characters in json".to_string());
    }
    Ok(val)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32c_standard_vector() {
        assert_eq!(crc32c(b"1234", b"56789"), 0xE306_9283);
    }

    #[test]
    fn frame_roundtrip_and_split_chunks() {
        let f = Frame {
            msg_type: MSG_HELLO,
            flags: 0,
            request_id: 42,
            payload: br#"{"ok":true,"text":"Xin chao"}"#.to_vec(),
        };
        let encoded = f.encode().unwrap();
        let mut dec = FrameDecoder::new();
        // Feed 1 byte at a time
        for &b in &encoded[..encoded.len() - 1] {
            dec.push(&[b]);
            assert_eq!(dec.next_frame().unwrap(), None);
        }
        dec.push(&[encoded[encoded.len() - 1]]);
        assert_eq!(dec.next_frame().unwrap(), Some(f));
    }

    #[test]
    fn frame_rejects_bad_magic_crc_version_and_oversize() {
        let f = Frame {
            msg_type: MSG_PING,
            flags: 0,
            request_id: 1,
            payload: vec![0u8; 20],
        };
        let mut bad_magic = f.encode().unwrap();
        bad_magic[0] ^= 0xFF;
        let mut d = FrameDecoder::new();
        d.push(&bad_magic);
        assert!(d.next_frame().unwrap_err().contains("bad magic"));

        let mut bad_ver = f.encode().unwrap();
        bad_ver[4] = 9;
        let mut d2 = FrameDecoder::new();
        d2.push(&bad_ver);
        assert!(d2.next_frame().unwrap_err().contains("unsupported version"));

        let mut bad_crc = f.encode().unwrap();
        let last = bad_crc.len() - 1;
        bad_crc[last] ^= 0x01;
        let mut d3 = FrameDecoder::new();
        d3.push(&bad_crc);
        assert!(d3.next_frame().unwrap_err().contains("crc32c mismatch"));

        // Oversized header payloadLen
        let mut big = vec![0u8; HEADER_SIZE];
        big[0..4].copy_from_slice(&TPH1_MAGIC.to_le_bytes());
        big[4] = TPH1_VERSION;
        big[5] = MSG_PING;
        big[12..16].copy_from_slice(&((MAX_CONTROL_PAYLOAD + 1) as u32).to_le_bytes());
        let mut d4 = FrameDecoder::new();
        d4.push(&big);
        assert!(d4.next_frame().unwrap_err().contains("exceeds max"));
    }

    #[test]
    fn json_unicode_and_roundtrip() {
        let input = r#"{"msg":"Xin chào 🚀 \u0041 \uD83D\uDE80","n":123,"arr":[true,false,null]}"#;
        let val = parse_json(input).unwrap();
        assert_eq!(val.get("msg").and_then(|v| v.as_str()), Some("Xin chào 🚀 A 🚀"));
        assert_eq!(val.get("n").and_then(|v| v.as_u64()), Some(123));
        let re = val.to_json_string();
        assert_eq!(parse_json(&re).unwrap(), val);
    }
}
