//! Windows Named Pipe server (`PIPE_REJECT_REMOTE_CLIENTS`, `FILE_FLAG_FIRST_PIPE_INSTANCE`,
//! protected user-SID DACL + Mandatory Label `ME`/`HI`, peer PID/SID/IL check,
//! mutual HMAC-SHA256 authentication, and zero-polling overlapped I/O).

use std::collections::BTreeMap;
use std::ffi::c_void;
use std::fs;
use std::mem::size_of;
use std::path::Path;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::conpty::ConptyApi;
use crate::crypto_hmac::{ct_eq, gen_nonce_hex, hex_decode, hmac_sha256, secure_zero};
use crate::protocol::*;
use crate::session::{now_ms, OutboundSender, SessionManager};
use crate::win32_ffi::*;

const PIPE_BUFFER_SIZE: DWORD = 64 * 1024;
const DEFAULT_IDLE_TTL_MS: u64 = 30 * 60 * 1000;
const DEFAULT_CRASH_RECOVERY_TTL_MS: u64 = 5 * 60 * 1000;

pub struct HostConfig {
    pub pipe_name: String,
    pub conpty_dir: Option<String>,
    pub meta_path: Option<String>,
    pub auth_token: [u8; 32],
    pub breakaway_supported: bool,
}

struct HostPolicy {
    keep_sessions_alive_on_quit: bool,
    idle_ttl_ms: u64,
    crash_recovery_ttl_ms: u64,
    detached_deadline: Option<Instant>,
    shutdown_requested: bool,
    client_connected: bool,
}

struct SharedHostState {
    policy: Mutex<HostPolicy>,
    cv: Condvar,
    should_exit: AtomicBool,
}

impl SharedHostState {
    fn new() -> Self {
        Self {
            policy: Mutex::new(HostPolicy {
                keep_sessions_alive_on_quit: false,
                idle_ttl_ms: DEFAULT_IDLE_TTL_MS,
                crash_recovery_ttl_ms: DEFAULT_CRASH_RECOVERY_TTL_MS,
                detached_deadline: None,
                shutdown_requested: false,
                client_connected: false,
            }),
            cv: Condvar::new(),
            should_exit: AtomicBool::new(false),
        }
    }

    fn arm_detach_timer(&self, use_idle_ttl: bool, active_sessions: usize) {
        let mut p = self.policy.lock().unwrap();
        p.client_connected = false;
        if p.shutdown_requested {
            self.should_exit.store(true, Ordering::SeqCst);
            self.cv.notify_all();
            return;
        }
        if active_sessions == 0 {
            p.detached_deadline = Some(Instant::now() + Duration::from_secs(2));
        } else {
            let ttl = if use_idle_ttl || p.keep_sessions_alive_on_quit {
                p.idle_ttl_ms
            } else {
                p.crash_recovery_ttl_ms
            };
            p.detached_deadline = Some(Instant::now() + Duration::from_millis(ttl.max(1000)));
        }
        self.cv.notify_all();
    }

    fn mark_client_connected(&self) {
        let mut p = self.policy.lock().unwrap();
        p.client_connected = true;
        p.detached_deadline = None;
        self.cv.notify_all();
    }
}

pub fn run_pipe_server(mut cfg: HostConfig) -> Result<(), String> {
    let (host_sid, host_il) = get_process_sid_and_il(None)?;
    let sddl = build_pipe_sddl(&host_sid, host_il);
    let sd = sddl_to_security_descriptor(&sddl)?;
    let pipe_wide = to_wide_nul(&cfg.pipe_name);

    let conpty_api = Arc::new(ConptyApi::load(cfg.conpty_dir.as_deref().map(Path::new))?);
    let shared = Arc::new(SharedHostState::new());

    let shared_for_exit = Arc::clone(&shared);
    let session_mgr = Arc::new(SessionManager::new(
        Arc::clone(&conpty_api),
        Arc::new(move || {
            shared_for_exit.cv.notify_all();
        }),
    ));

    // Watchdog thread sleeps on Condvar until detached deadline expires or shutdown completes (0% idle CPU)
    let wd_shared = Arc::clone(&shared);
    let wd_mgr = Arc::clone(&session_mgr);
    let wd_pipe = cfg.pipe_name.clone();
    let watchdog_handle = thread::spawn(move || loop {
        if wd_shared.should_exit.load(Ordering::SeqCst) {
            break;
        }
        let p = wd_shared.policy.lock().unwrap();
        if wd_shared.should_exit.load(Ordering::SeqCst) {
            break;
        }
        if !p.client_connected {
            if let Some(deadline) = p.detached_deadline {
                let now = Instant::now();
                if now >= deadline || wd_mgr.active_count() == 0 && now + Duration::from_secs(2) >= deadline {
                    drop(p);
                    wd_shared.should_exit.store(true, Ordering::SeqCst);
                    wd_mgr.close_all();
                    // Wake blocking ConnectNamedPipe in main loop by opening & closing? No, exit cleanly
                    let _ = wd_pipe;
                    break;
                }
                let wait = deadline.saturating_duration_since(now);
                let _ = wd_shared.cv.wait_timeout(p, wait).unwrap();
                continue;
            }
        }
        drop(wd_shared.cv.wait(p).unwrap());
    });

    let mut first_instance = true;
    while !shared.should_exit.load(Ordering::SeqCst) {
        let open_mode = PIPE_ACCESS_DUPLEX
            | FILE_FLAG_OVERLAPPED
            | if first_instance {
                FILE_FLAG_FIRST_PIPE_INSTANCE
            } else {
                0
            };

        let sa = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as DWORD,
            lpSecurityDescriptor: sd,
            bInheritHandle: FALSE,
        };
        let raw_pipe = unsafe {
            CreateNamedPipeW(
                pipe_wide.as_ptr(),
                open_mode,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                PIPE_BUFFER_SIZE,
                PIPE_BUFFER_SIZE,
                0,
                &sa,
            )
        };
        if raw_pipe == INVALID_HANDLE_VALUE {
            let err = unsafe { GetLastError() };
            unsafe { LocalFree(sd) };
            secure_zero(&mut cfg.auth_token);
            return Err(format!("CreateNamedPipeW failed: {err}"));
        }
        first_instance = false;
        let pipe = OwnedHandle(raw_pipe);

        // Overlapped ConnectNamedPipe so watchdog timeout can wake us without polling
        let connect_evt = OwnedHandle(unsafe { CreateEventW(null_mut(), TRUE, FALSE, null_mut()) });
        if !connect_evt.is_valid() {
            continue;
        }
        let mut ov = OVERLAPPED {
            hEvent: connect_evt.raw(),
            ..Default::default()
        };
        let conn_ok = unsafe { ConnectNamedPipe(pipe.raw(), &mut ov) };
        let mut connected = conn_ok != 0;
        if !connected {
            let err = unsafe { GetLastError() };
            if err == ERROR_PIPE_CONNECTED {
                connected = true;
            } else if err == ERROR_IO_PENDING {
                loop {
                    if shared.should_exit.load(Ordering::SeqCst) {
                        unsafe { CancelIoEx(pipe.raw(), &ov) };
                        break;
                    }
                    let timeout_ms = {
                        let p = shared.policy.lock().unwrap();
                        match p.detached_deadline {
                            Some(d) => {
                                let rem = d.saturating_duration_since(Instant::now());
                                if rem.is_zero() {
                                    0
                                } else {
                                    rem.as_millis().min(60_000) as DWORD
                                }
                            }
                            None => 5_000,
                        }
                    };
                    if timeout_ms == 0 && shared.should_exit.load(Ordering::SeqCst) {
                        unsafe { CancelIoEx(pipe.raw(), &ov) };
                        break;
                    }
                    let w = unsafe { WaitForSingleObject(connect_evt.raw(), timeout_ms) };
                    if w == WAIT_OBJECT_0 {
                        let mut dummy: DWORD = 0;
                        if unsafe { GetOverlappedResult(pipe.raw(), &ov, &mut dummy, FALSE) } != 0 {
                            connected = true;
                        }
                        break;
                    } else if w == WAIT_TIMEOUT {
                        let should_stop = {
                            let p = shared.policy.lock().unwrap();
                            p.detached_deadline
                                .map(|d| Instant::now() >= d)
                                .unwrap_or(false)
                        };
                        if should_stop || shared.should_exit.load(Ordering::SeqCst) {
                            unsafe { CancelIoEx(pipe.raw(), &ov) };
                            shared.should_exit.store(true, Ordering::SeqCst);
                            shared.cv.notify_all();
                            break;
                        }
                    } else {
                        unsafe { CancelIoEx(pipe.raw(), &ov) };
                        break;
                    }
                }
            }
        }

        if !connected || shared.should_exit.load(Ordering::SeqCst) {
            unsafe { DisconnectNamedPipe(pipe.raw()) };
            if shared.should_exit.load(Ordering::SeqCst) {
                break;
            }
            continue;
        }

        // Verify peer PID -> TokenUser SID == host SID AND IntegrityLevel matches UIPI boundary
        let mut client_pid: DWORD = 0;
        if unsafe { GetNamedPipeClientProcessId(pipe.raw(), &mut client_pid) } == 0
            || client_pid == 0
        {
            unsafe { DisconnectNamedPipe(pipe.raw()) };
            continue;
        }
        match get_process_sid_and_il(Some(client_pid)) {
            Ok((client_sid, client_il)) => {
                let il_ok = if host_il >= SECURITY_MANDATORY_HIGH_RID {
                    client_il >= SECURITY_MANDATORY_HIGH_RID
                } else {
                    client_il >= SECURITY_MANDATORY_MEDIUM_RID
                };
                if client_sid != host_sid || !il_ok {
                    unsafe { DisconnectNamedPipe(pipe.raw()) };
                    continue;
                }
            }
            Err(_) => {
                unsafe { DisconnectNamedPipe(pipe.raw()) };
                continue;
            }
        }

        let explicit_detach = handle_client_connection(
            pipe.raw(),
            &cfg,
            &conpty_api,
            &session_mgr,
            &shared,
        );
        unsafe { DisconnectNamedPipe(pipe.raw()) };

        session_mgr.detach("*");
        if shared.should_exit.load(Ordering::SeqCst) {
            break;
        }
        let active = session_mgr.active_count();
        shared.arm_detach_timer(explicit_detach, active);
    }

    session_mgr.close_all();
    shared.cv.notify_all();
    let _ = watchdog_handle.join();

    if let Some(meta_path) = &cfg.meta_path {
        let _ = fs::remove_file(meta_path);
    }
    unsafe { LocalFree(sd) };
    secure_zero(&mut cfg.auth_token);
    Ok(())
}

fn overlapped_read_chunk(pipe: HANDLE, evt: HANDLE, buf: &mut [u8]) -> Result<usize, DWORD> {
    let mut ov = OVERLAPPED {
        hEvent: evt,
        ..Default::default()
    };
    unsafe { ResetEvent(evt) };
    let mut n: DWORD = 0;
    let ok = unsafe {
        ReadFile(
            pipe,
            buf.as_mut_ptr() as *mut c_void,
            buf.len() as DWORD,
            &mut n,
            &mut ov,
        )
    };
    if ok != 0 {
        return Ok(n as usize);
    }
    let err = unsafe { GetLastError() };
    if err == ERROR_IO_PENDING {
        if unsafe { GetOverlappedResult(pipe, &ov, &mut n, TRUE) } != 0 {
            return Ok(n as usize);
        }
        return Err(unsafe { GetLastError() });
    }
    Err(err)
}

fn overlapped_write_all(pipe: HANDLE, evt: HANDLE, data: &[u8]) -> Result<(), DWORD> {
    let mut off = 0usize;
    while off < data.len() {
        let mut ov = OVERLAPPED {
            hEvent: evt,
            ..Default::default()
        };
        unsafe { ResetEvent(evt) };
        let chunk = &data[off..];
        let mut n: DWORD = 0;
        let ok = unsafe {
            WriteFile(
                pipe,
                chunk.as_ptr() as *const c_void,
                chunk.len() as DWORD,
                &mut n,
                &mut ov,
            )
        };
        if ok != 0 {
            off += n as usize;
            continue;
        }
        let err = unsafe { GetLastError() };
        if err == ERROR_IO_PENDING {
            if unsafe { GetOverlappedResult(pipe, &ov, &mut n, TRUE) } != 0 {
                off += n as usize;
                continue;
            }
            return Err(unsafe { GetLastError() });
        }
        return Err(err);
    }
    Ok(())
}

/// Returns `true` if client sent an explicit `SHUTDOWN('detach-idle')`.
fn handle_client_connection(
    pipe_raw: HANDLE,
    cfg: &HostConfig,
    conpty_api: &Arc<ConptyApi>,
    session_mgr: &Arc<SessionManager>,
    shared: &Arc<SharedHostState>,
) -> bool {
    let write_evt = OwnedHandle(unsafe { CreateEventW(null_mut(), TRUE, FALSE, null_mut()) });
    let read_evt = OwnedHandle(unsafe { CreateEventW(null_mut(), TRUE, FALSE, null_mut()) });
    if !write_evt.is_valid() || !read_evt.is_valid() {
        return false;
    }

    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let writer_pipe = pipe_raw as usize;
    let writer_evt = write_evt.raw() as usize;
    let writer_stop = Arc::new(AtomicBool::new(false));
    let writer_thread = thread::spawn(move || {
        while let Ok(frame_bytes) = rx.recv() {
            if overlapped_write_all(writer_pipe as HANDLE, writer_evt as HANDLE, &frame_bytes)
                .is_err()
            {
                break;
            }
        }
    });

    let sender: OutboundSender = Arc::new(move |bytes| {
        let _ = tx.send(bytes);
    });

    let mut decoder = FrameDecoder::new();
    let mut buf = vec![0u8; PIPE_BUFFER_SIZE as usize];
    let mut authenticated = false;
    let mut explicit_detach = false;
    let mut flush_before_disconnect = false;

    'conn: loop {
        let n = match overlapped_read_chunk(pipe_raw, read_evt.raw(), &mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => break,
        };
        decoder.push(&buf[..n]);

        loop {
            let frame = match decoder.next_frame() {
                Ok(Some(f)) => f,
                Ok(None) => break,
                Err(err) => {
                    send_error(&sender, 0, "PROTOCOL_ERROR", &err, true);
                    flush_before_disconnect = true;
                    break 'conn;
                }
            };

            if !authenticated {
                if frame.msg_type != MSG_HELLO {
                    send_error(&sender, frame.request_id, "AUTH_REQUIRED", "Expected HELLO", true);
                    flush_before_disconnect = true;
                    break 'conn;
                }
                let Ok(text) = std::str::from_utf8(&frame.payload) else {
                    send_error(&sender, frame.request_id, "AUTH_FAILED", "Invalid HELLO UTF-8", true);
                    flush_before_disconnect = true;
                    break 'conn;
                };
                let Ok(json) = parse_json(text) else {
                    send_error(&sender, frame.request_id, "AUTH_FAILED", "Invalid HELLO JSON", true);
                    flush_before_disconnect = true;
                    break 'conn;
                };
                let client_nonce = json
                    .get("clientNonce")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let client_mac_hex = json
                    .get("clientMac")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let expected_mac = hmac_sha256(
                    &cfg.auth_token,
                    format!("termi-pty-v1:client:{client_nonce}").as_bytes(),
                );
                let Some(client_mac) = hex_decode(client_mac_hex) else {
                    send_error(&sender, frame.request_id, "AUTH_FAILED", "Malformed HMAC", true);
                    flush_before_disconnect = true;
                    break 'conn;
                };
                if client_nonce.len() < 16 || !ct_eq(&expected_mac, &client_mac) {
                    send_error(&sender, frame.request_id, "AUTH_FAILED", "Authentication failed", true);
                    flush_before_disconnect = true;
                    break 'conn;
                }

                authenticated = true;
                shared.mark_client_connected();

                let server_nonce = gen_nonce_hex();
                let server_mac = hmac_sha256(
                    &cfg.auth_token,
                    format!("termi-pty-v1:server:{client_nonce}:{server_nonce}").as_bytes(),
                );
                let p = shared.policy.lock().unwrap();
                let mut resp = BTreeMap::new();
                resp.insert("hostVersion".into(), JsonValue::String(env!("CARGO_PKG_VERSION").into()));
                resp.insert("hostPid".into(), JsonValue::Number(unsafe { GetCurrentProcessId() } as f64));
                resp.insert("serverNonce".into(), JsonValue::String(server_nonce));
                resp.insert("serverMac".into(), JsonValue::String(crate::crypto_hmac::hex_encode(&server_mac)));
                resp.insert("conptyRuntime".into(), JsonValue::String(conpty_api.runtime.clone()));
                resp.insert(
                    "conptyBinaryPath".into(),
                    conpty_api
                        .binary_path
                        .clone()
                        .map(JsonValue::String)
                        .unwrap_or(JsonValue::Null),
                );
                resp.insert(
                    "conptyFallbackReason".into(),
                    conpty_api
                        .fallback_reason
                        .clone()
                        .map(JsonValue::String)
                        .unwrap_or(JsonValue::Null),
                );
                resp.insert("breakawaySupported".into(), JsonValue::Bool(cfg.breakaway_supported));
                resp.insert("sessionCount".into(), JsonValue::Number(session_mgr.active_count() as f64));
                resp.insert("idleTtlMs".into(), JsonValue::Number(p.idle_ttl_ms as f64));
                resp.insert("crashRecoveryTtlMs".into(), JsonValue::Number(p.crash_recovery_ttl_ms as f64));
                drop(p);
                send_json(&sender, MSG_HELLO_ACK, FLAG_RESPONSE, frame.request_id, JsonValue::Object(resp));
                continue;
            }

            // Authenticated command dispatch
            match frame.msg_type {
                MSG_PING => {
                    let ts = if frame.payload.len() >= 8 {
                        u64::from_le_bytes(frame.payload[0..8].try_into().unwrap())
                    } else {
                        now_ms()
                    };
                    let mut p = Vec::with_capacity(20);
                    p.extend_from_slice(&ts.to_le_bytes());
                    p.extend_from_slice(&(session_mgr.active_count() as u32).to_le_bytes());
                    p.extend_from_slice(&get_self_private_bytes().to_le_bytes());
                    if let Ok(enc) = (Frame {
                        msg_type: MSG_PONG,
                        flags: FLAG_RESPONSE,
                        request_id: frame.request_id,
                        payload: p,
                    })
                    .encode()
                    {
                        sender(enc);
                    }
                }
                MSG_WRITE => {
                    if let Ok((sid, raw)) = decode_sid_prefix(&frame.payload) {
                        let _ = session_mgr.write(sid, raw);
                    }
                }
                MSG_ACK => {
                    if let Ok((sid, rest)) = decode_sid_prefix(&frame.payload) {
                        if rest.len() >= 4 {
                            let bytes = u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]);
                            session_mgr.acknowledge(sid, bytes as usize);
                        }
                    }
                }
                MSG_RESIZE => {
                    if let Ok((sid, rest)) = decode_sid_prefix(&frame.payload) {
                        if rest.len() >= 4 {
                            let cols = u16::from_le_bytes([rest[0], rest[1]]);
                            let rows = u16::from_le_bytes([rest[2], rest[3]]);
                            let _ = session_mgr.resize(sid, cols, rows);
                        }
                    }
                }
                MSG_SPAWN => {
                    handle_spawn(&frame, session_mgr, conpty_api, &sender);
                }
                MSG_LIST => {
                    let mut resp = BTreeMap::new();
                    resp.insert("sessions".into(), JsonValue::Array(session_mgr.list_sessions()));
                    send_json(&sender, MSG_LIST_OK, FLAG_RESPONSE, frame.request_id, JsonValue::Object(resp));
                }
                MSG_ATTACH => {
                    if let Ok(json) = parse_payload_json(&frame.payload) {
                        let sid = json.get("sessionId").and_then(|v| v.as_str()).unwrap_or("");
                        let last_seq = json.get("lastSeenSeq").and_then(|v| v.as_u64());
                        let max_lines = json.get("maxLines").and_then(|v| v.as_u64()).unwrap_or(1000) as usize;
                        let max_bytes = json
                            .get("maxBytes")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(512 * 1024) as usize;
                        match session_mgr.attach(
                            frame.request_id,
                            sid,
                            last_seq,
                            max_lines,
                            max_bytes.min(2 * 1024 * 1024),
                            Arc::clone(&sender),
                        ) {
                            Ok(val) => send_json(&sender, MSG_ATTACH_READY, FLAG_RESPONSE, frame.request_id, val),
                            Err(e) => send_error(&sender, frame.request_id, "ATTACH_FAILED", &e, false),
                        }
                    }
                }
                MSG_REPLAY => {
                    if let Ok(json) = parse_payload_json(&frame.payload) {
                        let sid = json.get("sessionId").and_then(|v| v.as_str()).unwrap_or("");
                        let from_seq = json.get("fromSeq").and_then(|v| v.as_u64());
                        let max_lines = json.get("maxLines").and_then(|v| v.as_u64()).unwrap_or(1000) as usize;
                        let max_bytes = json
                            .get("maxBytes")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(512 * 1024) as usize;
                        if let Err(e) = session_mgr.replay_only(
                            frame.request_id,
                            sid,
                            from_seq,
                            max_lines,
                            max_bytes.min(2 * 1024 * 1024),
                            &sender,
                        ) {
                            send_error(&sender, frame.request_id, "REPLAY_FAILED", &e, false);
                        }
                    }
                }
                MSG_DETACH => {
                    if let Ok(json) = parse_payload_json(&frame.payload) {
                        let sid = json.get("sessionId").and_then(|v| v.as_str()).unwrap_or("*");
                        session_mgr.detach(sid);
                    }
                }
                MSG_CLOSE => {
                    if let Ok(json) = parse_payload_json(&frame.payload) {
                        let sid = json.get("sessionId").and_then(|v| v.as_str()).unwrap_or("");
                        let ok = session_mgr.close_session(sid);
                        let mut resp = BTreeMap::new();
                        resp.insert("ok".into(), JsonValue::Bool(ok));
                        send_json(&sender, MSG_CLOSE_OK, FLAG_RESPONSE, frame.request_id, JsonValue::Object(resp));
                    }
                }
                MSG_SET_POLICY => {
                    if let Ok(json) = parse_payload_json(&frame.payload) {
                        let mut p = shared.policy.lock().unwrap();
                        if let Some(keep) = json.get("keepSessionsAliveOnQuit").and_then(|v| v.as_bool()) {
                            p.keep_sessions_alive_on_quit = keep;
                        }
                        if let Some(ttl) = json.get("idleTtlMs").and_then(|v| v.as_u64()) {
                            p.idle_ttl_ms = ttl.clamp(1000, 86_400_000);
                        }
                        if let Some(cttl) = json.get("crashRecoveryTtlMs").and_then(|v| v.as_u64()) {
                            p.crash_recovery_ttl_ms = cttl.clamp(1000, 3_600_000);
                        }
                        if let Some(rb) = json.get("defaultRingBytes").and_then(|v| v.as_u64()) {
                            session_mgr.set_default_ring_bytes(rb as usize);
                        }
                    }
                }
                MSG_SHUTDOWN => {
                    let mode = parse_payload_json(&frame.payload)
                        .ok()
                        .and_then(|j| j.get("mode").and_then(|v| v.as_str()).map(|s| s.to_string()))
                        .unwrap_or_else(|| "kill-all".to_string());
                    let ttl_override = parse_payload_json(&frame.payload)
                        .ok()
                        .and_then(|j| j.get("idleTtlMs").and_then(|v| v.as_u64()));
                    if let Some(ttl) = ttl_override {
                        shared.policy.lock().unwrap().idle_ttl_ms = ttl.clamp(1000, 86_400_000);
                    }
                    let mut resp = BTreeMap::new();
                    resp.insert("ok".into(), JsonValue::Bool(true));
                    resp.insert("mode".into(), JsonValue::String(mode.clone()));
                    send_json(&sender, MSG_SHUTDOWN_ACK, FLAG_RESPONSE, frame.request_id, JsonValue::Object(resp));
                    flush_before_disconnect = true;
                    if mode == "detach-idle" {
                        explicit_detach = true;
                        break 'conn;
                    } else {
                        shared.policy.lock().unwrap().shutdown_requested = true;
                        shared.should_exit.store(true, Ordering::SeqCst);
                        shared.cv.notify_all();
                        break 'conn;
                    }
                }
                _ => {
                    send_error(
                        &sender,
                        frame.request_id,
                        "UNSUPPORTED_OP",
                        &format!("Unsupported opcode 0x{:02x}", frame.msg_type),
                        false,
                    );
                }
            }
        }
    }

    // Detach ALL sessions BEFORE dropping `sender` & joining `writer_thread`,
    // otherwise live session reader threads still hold clones of `mpsc::Sender`
    // and `rx.recv()` would deadlock forever (blocking the next client reconnect!).
    session_mgr.detach("*");
    writer_stop.store(true, Ordering::SeqCst);
    drop(sender);
    let _ = writer_thread.join();
    if flush_before_disconnect {
        unsafe {
            FlushFileBuffers(pipe_raw);
        }
    }
    explicit_detach
}

fn handle_spawn(
    frame: &Frame,
    session_mgr: &Arc<SessionManager>,
    conpty_api: &Arc<ConptyApi>,
    sender: &OutboundSender,
) {
    let Ok(json) = parse_payload_json(&frame.payload) else {
        send_error(sender, frame.request_id, "BAD_PAYLOAD", "Invalid SPAWN JSON", false);
        return;
    };
    let session_id = json
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let executable = json
        .get("executable")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if session_id.is_empty() || executable.is_empty() {
        send_error(sender, frame.request_id, "BAD_PAYLOAD", "Missing sessionId or executable", false);
        return;
    }
    let profile_id = json.get("profileId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let shell_name = json.get("shellName").and_then(|v| v.as_str()).unwrap_or(&executable).to_string();
    let shell_kind = json.get("shellKind").and_then(|v| v.as_str()).unwrap_or("custom").to_string();
    let cwd = json.get("cwd").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let cols = json.get("cols").and_then(|v| v.as_u64()).unwrap_or(100) as u16;
    let rows = json.get("rows").and_then(|v| v.as_u64()).unwrap_or(30) as u16;
    let shell_integration_active = json
        .get("shellIntegrationActive")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let ring_bytes = json.get("ringBufferBytes").and_then(|v| v.as_u64()).map(|v| v as usize);
    let ssh_context_json = json.get("sshContext").map(|v| v.to_json_string());

    let args: Vec<String> = json
        .get("args")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let mut env_map = BTreeMap::new();
    if let Some(obj) = json.get("env").and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                env_map.insert(k.clone(), s.to_string());
            }
        }
    }

    match session_mgr.spawn_session(
        session_id,
        profile_id,
        shell_name,
        shell_kind,
        executable,
        args,
        cwd,
        env_map,
        cols,
        rows,
        shell_integration_active,
        ssh_context_json,
        ring_bytes,
        Some(Arc::clone(sender)),
    ) {
        Ok(meta) => {
            let mut resp = BTreeMap::new();
            resp.insert("session".into(), meta);
            resp.insert("conptyRuntime".into(), JsonValue::String(conpty_api.runtime.clone()));
            resp.insert(
                "conptyBinaryPath".into(),
                conpty_api
                    .binary_path
                    .clone()
                    .map(JsonValue::String)
                    .unwrap_or(JsonValue::Null),
            );
            resp.insert(
                "conptyFallbackReason".into(),
                conpty_api
                    .fallback_reason
                    .clone()
                    .map(JsonValue::String)
                    .unwrap_or(JsonValue::Null),
            );
            send_json(sender, MSG_SPAWN_OK, FLAG_RESPONSE, frame.request_id, JsonValue::Object(resp));
        }
        Err(e) => send_error(sender, frame.request_id, "SPAWN_FAILED", &e, false),
    }
}

fn parse_payload_json(payload: &[u8]) -> Result<JsonValue, String> {
    let text = std::str::from_utf8(payload).map_err(|_| "invalid utf-8 payload".to_string())?;
    parse_json(text)
}

fn send_json(sender: &OutboundSender, op: u8, flags: u16, request_id: u32, val: JsonValue) {
    if let Ok(enc) = (Frame {
        msg_type: op,
        flags,
        request_id,
        payload: val.to_json_string().into_bytes(),
    })
    .encode()
    {
        sender(enc);
    }
}

fn send_error(sender: &OutboundSender, request_id: u32, code: &str, message: &str, fatal: bool) {
    let mut m = BTreeMap::new();
    m.insert("code".into(), JsonValue::String(code.into()));
    m.insert("message".into(), JsonValue::String(message.into()));
    m.insert("fatal".into(), JsonValue::Bool(fatal));
    send_json(sender, MSG_ERROR, FLAG_RESPONSE, request_id, JsonValue::Object(m));
}
