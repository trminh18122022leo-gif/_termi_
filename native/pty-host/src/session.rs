//! Session lifecycle manager: per-session ConPTY, Job Object (`KILL_ON_JOB_CLOSE`),
//! blocking reader thread (0% idle CPU), backpressure (`ReadFile` pause/resume),
//! continuous detached draining into RingBuffer, and clean teardown.

use std::collections::BTreeMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::conpty::{spawn_conpty_process, ConptyApi};
use crate::protocol::{encode_data_out, encode_replay_chunk, Frame, JsonValue, MSG_SESSION_EXIT};
use crate::ring_buffer::{RingBuffer, DEFAULT_RING_CAPACITY, MAX_TOTAL_RING_BYTES};
use crate::win32_ffi::*;

pub const HIGH_WATERMARK_BYTES: usize = 512 * 1024;
pub const LOW_WATERMARK_BYTES: usize = 128 * 1024;
pub const COALESCE_BURST_BYTES: usize = 64 * 1024;
pub const COALESCE_FAST_MS: u64 = 4;
pub const COALESCE_LOADED_MS: u64 = 8;
pub const INTERACTIVE_IMMEDIATE_MAX: usize = 512;

pub type OutboundSender = Arc<dyn Fn(Vec<u8>) + Send + Sync>;

pub struct SessionMeta {
    pub session_id: String,
    pub profile_id: String,
    pub shell_name: String,
    pub shell_kind: String,
    pub pid: u32,
    pub cwd: String,
    pub title: String,
    pub cols: u16,
    pub rows: u16,
    pub created_at: u64,
    pub status: String,
    pub exit_code: Option<i32>,
    pub exited_at: Option<u64>,
    pub shell_integration_active: bool,
    pub ssh_context_json: Option<String>,
}

impl SessionMeta {
    pub fn to_json(&self) -> JsonValue {
        let mut m = BTreeMap::new();
        m.insert("sessionId".into(), JsonValue::String(self.session_id.clone()));
        m.insert("profileId".into(), JsonValue::String(self.profile_id.clone()));
        m.insert("shellName".into(), JsonValue::String(self.shell_name.clone()));
        m.insert("shellKind".into(), JsonValue::String(self.shell_kind.clone()));
        m.insert("pid".into(), JsonValue::Number(self.pid as f64));
        m.insert("cwd".into(), JsonValue::String(self.cwd.clone()));
        m.insert("title".into(), JsonValue::String(self.title.clone()));
        m.insert("cols".into(), JsonValue::Number(self.cols as f64));
        m.insert("rows".into(), JsonValue::Number(self.rows as f64));
        m.insert("createdAt".into(), JsonValue::Number(self.created_at as f64));
        m.insert("status".into(), JsonValue::String(self.status.clone()));
        m.insert(
            "exitCode".into(),
            self.exit_code
                .map(|c| JsonValue::Number(c as f64))
                .unwrap_or(JsonValue::Null),
        );
        m.insert(
            "shellIntegrationActive".into(),
            JsonValue::Bool(self.shell_integration_active),
        );
        if let Some(ssh_raw) = &self.ssh_context_json {
            if let Ok(parsed) = crate::protocol::parse_json(ssh_raw) {
                m.insert("sshContext".into(), parsed);
            }
        }
        JsonValue::Object(m)
    }
}

struct FlowState {
    attached: bool,
    unacked_bytes: usize,
    paused_for_bp: bool,
    closing: bool,
    ring: RingBuffer,
    meta: SessionMeta,
    sender: Option<OutboundSender>,
}

struct SessionInner {
    state: Mutex<FlowState>,
    cv: Condvar,
    hpcon: Mutex<usize>,
    h_pipe_in: Mutex<Option<OwnedHandle>>,
    h_pipe_out_raw: usize, // borrowed by reader thread until closing
    h_job: Mutex<Option<OwnedHandle>>,
    h_process: Mutex<Option<OwnedHandle>>,
    closed_flag: AtomicBool,
    conpty_api: Arc<ConptyApi>,
}

impl SessionInner {
    fn terminate_and_cleanup(&self, grace_ms: u64) {
        if self.closed_flag.swap(true, Ordering::SeqCst) {
            return;
        }
        {
            let mut st = self.state.lock().unwrap();
            st.closing = true;
            st.attached = false;
            st.sender = None;
            st.ring.clear();
            self.cv.notify_all();
        }
        // Close write pipe to signal EOF to ConPTY child
        let _ = self.h_pipe_in.lock().unwrap().take();

        // Release / close PseudoConsole
        let hpcon = {
            let mut g = self.hpcon.lock().unwrap();
            let h = *g as HPCON;
            *g = 0;
            h
        };
        if !hpcon.is_null() {
            unsafe {
                if let Some(release) = self.conpty_api.release {
                    let _ = release(hpcon);
                }
            }
        }

        // Wait briefly for graceful shell exit
        if let Some(proc_h) = self.h_process.lock().unwrap().as_ref() {
            if grace_ms > 0 {
                unsafe {
                    WaitForSingleObject(proc_h.raw(), grace_ms as DWORD);
                }
            }
        }

        // Atomically terminate session Job Object (kills entire descendant tree)
        if let Some(job) = self.h_job.lock().unwrap().take() {
            unsafe {
                TerminateJobObject(job.raw(), 1);
            }
            drop(job);
        }

        if !hpcon.is_null() {
            unsafe {
                (self.conpty_api.close)(hpcon);
            }
        }

        let _ = self.h_process.lock().unwrap().take();
        // Cancel any pending blocking ReadFile on reader thread
        unsafe {
            CancelIoEx(self.h_pipe_out_raw as HANDLE, std::ptr::null());
        }
    }
}

pub struct SessionManager {
    api: Arc<ConptyApi>,
    sessions: Mutex<BTreeMap<String, Arc<SessionInner>>>,
    total_ring_bytes: Mutex<usize>,
    default_ring_bytes: Mutex<usize>,
    on_session_exit: Arc<dyn Fn() + Send + Sync>,
}

impl SessionManager {
    pub fn new(api: Arc<ConptyApi>, on_session_exit: Arc<dyn Fn() + Send + Sync>) -> Self {
        Self {
            api,
            sessions: Mutex::new(BTreeMap::new()),
            total_ring_bytes: Mutex::new(0),
            default_ring_bytes: Mutex::new(DEFAULT_RING_CAPACITY),
            on_session_exit,
        }
    }

    pub fn set_default_ring_bytes(&self, bytes: usize) {
        let clamped = bytes.clamp(64 * 1024, 2 * 1024 * 1024);
        *self.default_ring_bytes.lock().unwrap() = clamped;
    }

    pub fn active_count(&self) -> usize {
        self.sessions
            .lock()
            .unwrap()
            .values()
            .filter(|s| s.state.lock().unwrap().meta.status == "running")
            .count()
    }

    pub fn list_sessions(&self) -> Vec<JsonValue> {
        self.sessions
            .lock()
            .unwrap()
            .values()
            .map(|s| s.state.lock().unwrap().meta.to_json())
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn spawn_session(
        &self,
        session_id: String,
        profile_id: String,
        shell_name: String,
        shell_kind: String,
        executable: String,
        args: Vec<String>,
        cwd: String,
        env_map: BTreeMap<String, String>,
        cols: u16,
        rows: u16,
        shell_integration_active: bool,
        ssh_context_json: Option<String>,
        requested_ring_bytes: Option<usize>,
        sender: Option<OutboundSender>,
    ) -> Result<JsonValue, String> {
        let desired_ring = requested_ring_bytes
            .unwrap_or(*self.default_ring_bytes.lock().unwrap())
            .clamp(64 * 1024, 2 * 1024 * 1024);

        {
            let mut total = self.total_ring_bytes.lock().unwrap();
            if *total + desired_ring > MAX_TOTAL_RING_BYTES {
                return Err("Maximum host scrollback memory budget (32 MiB) reached".to_string());
            }
            *total += desired_ring;
        }

        let spawned = match spawn_conpty_process(
            &self.api,
            &executable,
            &args,
            &cwd,
            &env_map,
            cols as i16,
            rows as i16,
        ) {
            Ok(s) => s,
            Err(e) => {
                let mut total = self.total_ring_bytes.lock().unwrap();
                *total = total.saturating_sub(desired_ring);
                return Err(e);
            }
        };

        let created_at = now_ms();
        let meta = SessionMeta {
            session_id: session_id.clone(),
            profile_id,
            shell_name: shell_name.clone(),
            shell_kind,
            pid: spawned.pid,
            cwd,
            title: shell_name,
            cols,
            rows,
            created_at,
            status: "running".to_string(),
            exit_code: None,
            exited_at: None,
            shell_integration_active,
            ssh_context_json,
        };
        let meta_json = meta.to_json();

        let h_pipe_out = spawned.h_pipe_out_read;
        let h_pipe_out_raw = h_pipe_out.raw() as usize;

        let inner = Arc::new(SessionInner {
            state: Mutex::new(FlowState {
                attached: sender.is_some(),
                unacked_bytes: 0,
                paused_for_bp: false,
                closing: false,
                ring: RingBuffer::new(desired_ring),
                meta,
                sender,
            }),
            cv: Condvar::new(),
            hpcon: Mutex::new(spawned.hpcon as usize),
            h_pipe_in: Mutex::new(Some(spawned.h_pipe_in_write)),
            h_pipe_out_raw,
            h_job: Mutex::new(Some(spawned.h_job)),
            h_process: Mutex::new(Some(spawned.h_process)),
            closed_flag: AtomicBool::new(false),
            conpty_api: Arc::clone(&self.api),
        });

        self.sessions
            .lock()
            .unwrap()
            .insert(session_id.clone(), Arc::clone(&inner));

        // Spawn dedicated blocking ConPTY reader thread (0% CPU when idle!)
        let reader_inner = Arc::clone(&inner);
        let reader_sid = session_id;
        let on_exit_notify = Arc::clone(&self.on_session_exit);
        thread::Builder::new()
            .name(format!("pty-read-{reader_sid}"))
            .spawn(move || {
                run_session_reader(reader_inner, h_pipe_out, reader_sid, on_exit_notify);
            })
            .map_err(|e| format!("failed to spawn reader thread: {e}"))?;

        Ok(meta_json)
    }

    pub fn write(&self, session_id: &str, data: &[u8]) -> Result<(), String> {
        let inner = self
            .sessions
            .lock()
            .unwrap()
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("session not found: {session_id}"))?;
        let guard = inner.h_pipe_in.lock().unwrap();
        let pipe = guard
            .as_ref()
            .ok_or_else(|| "session input pipe closed".to_string())?;
        let mut written_total = 0usize;
        while written_total < data.len() {
            let chunk = &data[written_total..];
            let mut n: DWORD = 0;
            let ok = unsafe {
                WriteFile(
                    pipe.raw(),
                    chunk.as_ptr() as *const c_void,
                    chunk.len() as DWORD,
                    &mut n,
                    std::ptr::null_mut(),
                )
            };
            if ok == 0 {
                return Err(format!("WriteFile to ConPTY failed: {}", unsafe {
                    GetLastError()
                }));
            }
            if n == 0 {
                break;
            }
            written_total += n as usize;
        }
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let inner = self
            .sessions
            .lock()
            .unwrap()
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("session not found: {session_id}"))?;
        let safe_cols = cols.clamp(10, 500);
        let safe_rows = rows.clamp(4, 200);
        let hpcon = *inner.hpcon.lock().unwrap() as HPCON;
        if hpcon.is_null() {
            return Err("session pseudo console closed".to_string());
        }
        let hr = unsafe {
            (inner.conpty_api.resize)(
                hpcon,
                COORD {
                    X: safe_cols as i16,
                    Y: safe_rows as i16,
                },
            )
        };
        if hr < 0 {
            return Err(format!("ResizePseudoConsole failed: 0x{:08x}", hr as u32));
        }
        let mut st = inner.state.lock().unwrap();
        st.meta.cols = safe_cols;
        st.meta.rows = safe_rows;
        Ok(())
    }

    pub fn acknowledge(&self, session_id: &str, bytes: usize) {
        if let Some(inner) = self.sessions.lock().unwrap().get(session_id).cloned() {
            let mut st = inner.state.lock().unwrap();
            st.unacked_bytes = st.unacked_bytes.saturating_sub(bytes);
            if st.paused_for_bp && st.unacked_bytes <= LOW_WATERMARK_BYTES {
                st.paused_for_bp = false;
                inner.cv.notify_all();
            }
        }
    }

    /// Atomically snapshots replay buffer and attaches client sender so zero bytes are lost or duplicated.
    pub fn attach(
        &self,
        request_id: u32,
        session_id: &str,
        last_seen_seq: Option<u64>,
        max_lines: usize,
        max_bytes: usize,
        sender: OutboundSender,
    ) -> Result<JsonValue, String> {
        let inner = self
            .sessions
            .lock()
            .unwrap()
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("session not found: {session_id}"))?;

        let (replay_bytes, seq_start, seq_end, truncated, in_alt, meta_json) = {
            let mut st = inner.state.lock().unwrap();
            let (slice, s0, s1, trunc) = match last_seen_seq {
                Some(seq) if seq > 0 => st.ring.slice_from(seq, max_bytes),
                _ => st.ring.slice_tail_lines(max_lines, max_bytes),
            };
            let in_alt = st.ring.in_alt_screen();
            // Switch to attached streaming strictly after snapshot `s1`
            st.attached = true;
            st.unacked_bytes = 0;
            st.paused_for_bp = false;
            st.sender = Some(Arc::clone(&sender));
            inner.cv.notify_all();
            (slice, s0, s1, trunc, in_alt, st.meta.to_json())
        };

        // Stream replay chunks (max 64 KiB each)
        if !replay_bytes.is_empty() {
            let total_len = replay_bytes.len();
            let mut off = 0usize;
            while off < total_len {
                let end = (off + COALESCE_BURST_BYTES).min(total_len);
                let is_final = end == total_len;
                let frame = encode_replay_chunk(
                    request_id,
                    session_id,
                    seq_start + off as u64,
                    seq_start + end as u64,
                    &replay_bytes[off..end],
                    is_final,
                )?;
                sender(frame);
                off = end;
            }
        }

        let mut res = BTreeMap::new();
        res.insert("session".into(), meta_json);
        res.insert("currentSeq".into(), JsonValue::Number(seq_end as f64));
        res.insert("replayStartSeq".into(), JsonValue::Number(seq_start as f64));
        res.insert("replayBytes".into(), JsonValue::Number(replay_bytes.len() as f64));
        res.insert("replayTruncated".into(), JsonValue::Bool(truncated));
        res.insert("inAltScreen".into(), JsonValue::Bool(in_alt));
        Ok(JsonValue::Object(res))
    }

    pub fn replay_only(
        &self,
        request_id: u32,
        session_id: &str,
        from_seq: Option<u64>,
        max_lines: usize,
        max_bytes: usize,
        sender: &OutboundSender,
    ) -> Result<(usize, u64, u64, bool), String> {
        let inner = self
            .sessions
            .lock()
            .unwrap()
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("session not found: {session_id}"))?;

        let (slice, s0, s1, trunc) = {
            let st = inner.state.lock().unwrap();
            match from_seq {
                Some(seq) if seq > 0 => st.ring.slice_from(seq, max_bytes),
                _ => st.ring.slice_tail_lines(max_lines, max_bytes),
            }
        };

        let mut off = 0usize;
        while off < slice.len() {
            let end = (off + COALESCE_BURST_BYTES).min(slice.len());
            let frame = encode_replay_chunk(
                request_id,
                session_id,
                s0 + off as u64,
                s0 + end as u64,
                &slice[off..end],
                end == slice.len(),
            )?;
            sender(frame);
            off = end;
        }
        Ok((slice.len(), s0, s1, trunc))
    }

    pub fn detach(&self, session_id: &str) {
        let sessions = self.sessions.lock().unwrap();
        if session_id == "*" {
            for inner in sessions.values() {
                let mut st = inner.state.lock().unwrap();
                st.attached = false;
                st.unacked_bytes = 0;
                st.paused_for_bp = false;
                st.sender = None;
                inner.cv.notify_all();
            }
        } else if let Some(inner) = sessions.get(session_id) {
            let mut st = inner.state.lock().unwrap();
            st.attached = false;
            st.unacked_bytes = 0;
            st.paused_for_bp = false;
            st.sender = None;
            inner.cv.notify_all();
        }
    }

    pub fn close_session(&self, session_id: &str) -> bool {
        let removed = self.sessions.lock().unwrap().remove(session_id);
        let Some(inner) = removed else {
            return false;
        };
        let cap = inner.state.lock().unwrap().ring.capacity();
        inner.terminate_and_cleanup(300);
        let mut total = self.total_ring_bytes.lock().unwrap();
        *total = total.saturating_sub(cap);
        true
    }

    pub fn close_all(&self) {
        let all: Vec<Arc<SessionInner>> = {
            let mut map = self.sessions.lock().unwrap();
            let values: Vec<Arc<SessionInner>> = map.values().cloned().collect();
            map.clear();
            values
        };
        for inner in all {
            inner.terminate_and_cleanup(300);
        }
        *self.total_ring_bytes.lock().unwrap() = 0;
    }
}

fn run_session_reader(
    inner: Arc<SessionInner>,
    h_pipe_out: OwnedHandle,
    session_id: String,
    on_exit_notify: Arc<dyn Fn() + Send + Sync>,
) {
    let mut read_buf = vec![0u8; COALESCE_BURST_BYTES];
    let mut coalesce_buf = Vec::<u8>::with_capacity(COALESCE_BURST_BYTES);
    let mut last_flush = Instant::now();

    loop {
        // Backpressure strictly when ATTACHED; when detached, ALWAYS drain into RingBuffer
        // so background AI agents / builds never deadlock on full ConPTY pipe buffers.
        {
            let mut st = inner.state.lock().unwrap();
            while st.attached && !st.closing && st.unacked_bytes >= HIGH_WATERMARK_BYTES {
                st.paused_for_bp = true;
                st = inner.cv.wait(st).unwrap();
            }
            if st.closing {
                break;
            }
        }

        let mut bytes_read: DWORD = 0;
        let ok = unsafe {
            ReadFile(
                h_pipe_out.raw(),
                read_buf.as_mut_ptr() as *mut c_void,
                read_buf.len() as DWORD,
                &mut bytes_read,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 || bytes_read == 0 {
            break;
        }

        let chunk = &read_buf[..bytes_read as usize];
        let mut send_now: Option<(OutboundSender, Vec<u8>, u64)> = None;

        {
            let mut st = inner.state.lock().unwrap();
            st.ring.push(chunk);
            let cur_seq = st.ring.end_offset();

            if st.attached {
                if let Some(sender) = st.sender.clone() {
                    if coalesce_buf.is_empty()
                        && chunk.len() <= INTERACTIVE_IMMEDIATE_MAX
                        && st.unacked_bytes < LOW_WATERMARK_BYTES
                    {
                        // Fast-path <0.1ms flush for interactive keystrokes
                        st.unacked_bytes += chunk.len();
                        send_now = Some((sender, chunk.to_vec(), cur_seq));
                        last_flush = Instant::now();
                    } else {
                        coalesce_buf.extend_from_slice(chunk);
                        let window_ms = if st.unacked_bytes >= COALESCE_BURST_BYTES {
                            COALESCE_LOADED_MS
                        } else {
                            COALESCE_FAST_MS
                        };
                        if coalesce_buf.len() >= COALESCE_BURST_BYTES
                            || last_flush.elapsed() >= Duration::from_millis(window_ms)
                        {
                            let mut pos = 0usize;
                            while pos < coalesce_buf.len() {
                                let end = (pos + COALESCE_BURST_BYTES).min(coalesce_buf.len());
                                let part = &coalesce_buf[pos..end];
                                let seq_part = cur_seq - (coalesce_buf.len() - end) as u64;
                                st.unacked_bytes += part.len();
                                if let Ok(frame) = encode_data_out(&session_id, seq_part, part) {
                                    sender(frame);
                                }
                                pos = end;
                            }
                            coalesce_buf.clear();
                            last_flush = Instant::now();
                        }
                    }
                }
            } else {
                coalesce_buf.clear();
            }
        }

        if let Some((sender, data, seq)) = send_now {
            if let Ok(frame) = encode_data_out(&session_id, seq, &data) {
                sender(frame);
            }
        }

        // Flush any residual coalesced bytes if no more immediate read data is pending
        if !coalesce_buf.is_empty() {
            let mut st = inner.state.lock().unwrap();
            if st.attached {
                if let Some(sender) = st.sender.clone() {
                    let cur_seq = st.ring.end_offset();
                    let mut pos = 0usize;
                    while pos < coalesce_buf.len() {
                        let end = (pos + COALESCE_BURST_BYTES).min(coalesce_buf.len());
                        let part = &coalesce_buf[pos..end];
                        let seq_part = cur_seq - (coalesce_buf.len() - end) as u64;
                        st.unacked_bytes += part.len();
                        if let Ok(frame) = encode_data_out(&session_id, seq_part, part) {
                            sender(frame);
                        }
                        pos = end;
                    }
                }
            }
            coalesce_buf.clear();
            last_flush = Instant::now();
        }
    }

    // Drain process exit code & emit SESSION_EXIT if not intentionally closed
    let mut exit_code: i32 = 0;
    if let Some(proc_h) = inner.h_process.lock().unwrap().as_ref() {
        unsafe {
            WaitForSingleObject(proc_h.raw(), 250);
            let mut code: DWORD = 0;
            if GetExitCodeProcess(proc_h.raw(), &mut code) != 0 {
                exit_code = code as i32;
            }
        }
    }

    let notify_frame = {
        let mut st = inner.state.lock().unwrap();
        let was_closing = st.closing;
        st.meta.status = "exited".to_string();
        st.meta.exit_code = Some(exit_code);
        st.meta.exited_at = Some(now_ms());
        if !was_closing {
            st.sender.clone().map(|sender| (sender, exit_code))
        } else {
            None
        }
    };

    if let Some((sender, code)) = notify_frame {
        let mut payload = BTreeMap::new();
        payload.insert("sessionId".into(), JsonValue::String(session_id));
        payload.insert("exitCode".into(), JsonValue::Number(code as f64));
        payload.insert("exitedAt".into(), JsonValue::Number(now_ms() as f64));
        if let Ok(encoded) = (Frame {
            msg_type: MSG_SESSION_EXIT,
            flags: 0,
            request_id: 0,
            payload: JsonValue::Object(payload).to_json_string().into_bytes(),
        })
        .encode()
        {
            sender(encoded);
        }
    }

    inner.terminate_and_cleanup(0);
    on_exit_notify();
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
