//! Bounded circular byte buffer with UTF-8, ANSI/OSC/DCS/APC boundary alignment,
//! and coarse alt-screen tracking for clean replay.

#![allow(dead_code)]

pub const DEFAULT_RING_CAPACITY: usize = 512 * 1024;
pub const MIN_RING_CAPACITY: usize = 64 * 1024;
pub const MAX_RING_CAPACITY: usize = 2 * 1024 * 1024;
pub const MAX_TOTAL_RING_BYTES: usize = 32 * 1024 * 1024;

const MAX_ANSI_ALIGN_SCAN: usize = 4096;

pub struct RingBuffer {
    data: Vec<u8>,
    capacity: usize,
    head: usize, // write position modulo capacity
    len: usize,
    base_offset: u64,
    end_offset: u64,
    in_alt_screen: bool,
    last_alt_screen_enter: Option<u64>,
    scan_tail: Vec<u8>,
}

impl RingBuffer {
    pub fn new(capacity: usize) -> Self {
        let cap = capacity.clamp(MIN_RING_CAPACITY, MAX_RING_CAPACITY);
        Self {
            data: vec![0u8; cap],
            capacity: cap,
            head: 0,
            len: 0,
            base_offset: 0,
            end_offset: 0,
            in_alt_screen: false,
            last_alt_screen_enter: None,
            scan_tail: Vec::new(),
        }
    }

    pub fn capacity(&self) -> usize {
        self.capacity
    }

    pub fn len(&self) -> usize {
        self.len
    }

    pub fn base_offset(&self) -> u64 {
        self.base_offset
    }

    pub fn end_offset(&self) -> u64 {
        self.end_offset
    }

    pub fn in_alt_screen(&self) -> bool {
        self.in_alt_screen
    }

    pub fn clear(&mut self) {
        self.head = 0;
        self.len = 0;
        self.base_offset = self.end_offset;
        self.in_alt_screen = false;
        self.last_alt_screen_enter = None;
        self.scan_tail.clear();
    }

    pub fn push(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let start_seq = self.end_offset;
        self.track_alt_screen(start_seq, bytes);

        if bytes.len() >= self.capacity {
            let tail = &bytes[bytes.len() - self.capacity..];
            self.data.copy_from_slice(tail);
            self.head = 0;
            self.len = self.capacity;
            self.end_offset += bytes.len() as u64;
            self.base_offset = self.end_offset - self.capacity as u64;
            return;
        }

        let first = (self.capacity - self.head).min(bytes.len());
        self.data[self.head..self.head + first].copy_from_slice(&bytes[..first]);
        let rem = bytes.len() - first;
        if rem > 0 {
            self.data[..rem].copy_from_slice(&bytes[first..]);
        }
        self.head = (self.head + bytes.len()) % self.capacity;
        self.len = (self.len + bytes.len()).min(self.capacity);
        self.end_offset += bytes.len() as u64;
        self.base_offset = self.end_offset - self.len as u64;
    }

    fn track_alt_screen(&mut self, chunk_start_seq: u64, bytes: &[u8]) {
        // Combine small tail for split CSI ? 1049/1047/47 h/l detection
        let tail_len = self.scan_tail.len();
        let mut combined = Vec::with_capacity(tail_len + bytes.len());
        combined.extend_from_slice(&self.scan_tail);
        combined.extend_from_slice(bytes);

        let mut i = 0;
        while i + 5 < combined.len() {
            if combined[i] == 0x1B && combined[i + 1] == b'[' && combined[i + 2] == b'?' {
                let mut j = i + 3;
                while j < combined.len() && combined[j].is_ascii_digit() {
                    j += 1;
                }
                if j < combined.len() && (combined[j] == b'h' || combined[j] == b'l') {
                    let param = &combined[i + 3..j];
                    if param == b"1049" || param == b"1047" || param == b"47" {
                        let abs_offset = if i >= tail_len {
                            chunk_start_seq + (i - tail_len) as u64
                        } else {
                            chunk_start_seq.saturating_sub((tail_len - i) as u64)
                        };
                        if combined[j] == b'h' {
                            self.in_alt_screen = true;
                            self.last_alt_screen_enter = Some(abs_offset);
                        } else {
                            self.in_alt_screen = false;
                        }
                    }
                    i = j + 1;
                    continue;
                }
            }
            i += 1;
        }

        let keep = combined.len().min(12);
        self.scan_tail.clear();
        self.scan_tail.extend_from_slice(&combined[combined.len() - keep..]);
    }

    fn copy_range(&self, start_seq: u64, end_seq: u64) -> Vec<u8> {
        let s = start_seq.clamp(self.base_offset, self.end_offset);
        let e = end_seq.clamp(s, self.end_offset);
        let count = (e - s) as usize;
        if count == 0 {
            return Vec::new();
        }
        let start_from_end = (self.end_offset - s) as usize;
        let idx = (self.head + self.capacity - (start_from_end % self.capacity)) % self.capacity;
        let first = (self.capacity - idx).min(count);
        let mut out = Vec::with_capacity(count);
        out.extend_from_slice(&self.data[idx..idx + first]);
        let rem = count - first;
        if rem > 0 {
            out.extend_from_slice(&self.data[..rem]);
        }
        out
    }

    /// Slices exact byte stream from `from_seq` (no ANSI trimming when `from_seq >= base_offset`,
    /// because caller is already synchronized mid-stream during live renderer reload).
    pub fn slice_from(&self, from_seq: u64, max_bytes: usize) -> (Vec<u8>, u64, u64, bool) {
        let truncated = from_seq < self.base_offset;
        let effective_start = if truncated {
            self.base_offset
        } else {
            from_seq.min(self.end_offset)
        };
        let available = (self.end_offset - effective_start) as usize;
        let start = if available > max_bytes {
            self.end_offset - max_bytes as u64
        } else {
            effective_start
        };
        let was_truncated = truncated || start > from_seq;
        let raw = self.copy_range(start, self.end_offset);
        if was_truncated {
            let skip = align_replay_start(&raw);
            let aligned_start = start + skip as u64;
            (raw[skip..].to_vec(), aligned_start, self.end_offset, true)
        } else {
            (raw, start, self.end_offset, false)
        }
    }

    /// Slices up to the last `max_lines` lines (bounded by `max_bytes`),
    /// aligning cleanly to UTF-8 and ANSI/OSC/DCS boundaries.
    pub fn slice_tail_lines(&self, max_lines: usize, max_bytes: usize) -> (Vec<u8>, u64, u64, bool) {
        if self.len == 0 {
            return (Vec::new(), self.end_offset, self.end_offset, false);
        }

        let cap_bytes = max_bytes.min(self.len);
        let candidate_start = if self.in_alt_screen {
            if let Some(alt_seq) = self.last_alt_screen_enter {
                if alt_seq >= self.base_offset && (self.end_offset - alt_seq) as usize <= max_bytes {
                    alt_seq
                } else {
                    self.end_offset - cap_bytes as u64
                }
            } else {
                self.end_offset - cap_bytes as u64
            }
        } else {
            self.end_offset - cap_bytes as u64
        };

        let raw = self.copy_range(candidate_start, self.end_offset);
        let mut start_rel = 0usize;
        if !self.in_alt_screen && max_lines > 0 {
            let mut newlines = 0usize;
            let mut i = raw.len();
            while i > 0 {
                i -= 1;
                if raw[i] == b'\n' {
                    newlines += 1;
                    if newlines >= max_lines {
                        start_rel = i + 1;
                        break;
                    }
                }
            }
        }

        let slice = &raw[start_rel..];
        let truncated = candidate_start > self.base_offset || start_rel > 0;
        let skip = if candidate_start + start_rel as u64 > self.base_offset {
            align_replay_start(slice)
        } else {
            0
        };
        let aligned_start = candidate_start + start_rel as u64 + skip as u64;
        (slice[skip..].to_vec(), aligned_start, self.end_offset, truncated)
    }
}

/// Computes how many leading bytes to skip so a truncated slice starts on a clean
/// UTF-8 codepoint boundary AND not inside an orphaned ANSI/OSC/DCS/APC sequence body.
pub fn align_replay_start(bytes: &[u8]) -> usize {
    if bytes.is_empty() {
        return 0;
    }

    // 1. UTF-8 continuation byte skip (0x80..0xBF, at most 3 bytes)
    let mut skip = 0usize;
    while skip < bytes.len() && skip < 3 && (bytes[skip] & 0xC0) == 0x80 {
        skip += 1;
    }

    // Check if an escape sequence or orphaned terminator appears before the first ESC/newline
    let scan_end = (skip + MAX_ANSI_ALIGN_SCAN).min(bytes.len());
    let window = &bytes[skip..scan_end];

    // If the slice starts inside an OSC/DCS/APC payload cut mid-sequence, a BEL (0x07)
    // or ST (ESC \) will arrive before any fresh ESC [ or ESC ].
    for (i, &b) in window.iter().enumerate() {
        if b == b'\n' || b == b'\r' {
            break;
        }
        if b == 0x07 {
            // Skip orphaned OSC payload up to and including BEL
            skip += i + 1;
            break;
        }
        if b == 0x1B {
            if i + 1 < window.len() && window[i + 1] == b'\\' {
                // Skip orphaned ST terminator (`ESC \`)
                skip += i + 2;
                break;
            }
            // Starts at a clean ESC introducer
            break;
        }
    }

    // 2. If starting directly at an orphaned CSI parameter fragment (no ESC, e.g. "38;2;255;0;0mRED"),
    // advance past the final CSI byte (e.g. 'm', 'H', 'J', 'K', 'h', 'l', 't') when the leading
    // token is strictly digits / ';' / '?' / '>' / '<' and contains at least one separator.
    let rem = &bytes[skip..];
    let csi_scan = rem.len().min(32);
    let mut has_sep = false;
    for (i, &b) in rem[..csi_scan].iter().enumerate() {
        if b.is_ascii_digit() || matches!(b, b';' | b'?' | b'>' | b'<') {
            if b == b';' || b == b'?' {
                has_sep = true;
            }
            continue;
        }
        if has_sep && i > 0 && matches!(b, b'm' | b'H' | b'J' | b'K' | b'h' | b'l' | b't') {
            skip += i + 1;
        }
        break;
    }

    // 3. Re-align UTF-8 in case terminator skip landed on a continuation byte
    while skip < bytes.len() && (bytes[skip] & 0xC0) == 0x80 {
        skip += 1;
    }

    skip.min(bytes.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_buffer_wraparound_and_utf8_vietnamese() {
        let mut rb = RingBuffer::new(MIN_RING_CAPACITY);
        let unit = "Tiếng Việt có dấu 🚀\r\n";
        // Write > 2x capacity so wrap-around happens cleanly
        let repeats = (MIN_RING_CAPACITY * 2) / unit.len() + 10;
        for _ in 0..repeats {
            rb.push(unit.as_bytes());
        }
        assert_eq!(rb.len(), MIN_RING_CAPACITY);
        assert!(rb.base_offset() > 0);

        let (slice, start, end, truncated) = rb.slice_tail_lines(5, 4096);
        assert!(truncated);
        assert_eq!(end, rb.end_offset());
        assert!(start >= rb.base_offset());
        let text = String::from_utf8(slice).expect("aligned replay MUST be valid UTF-8");
        assert!(text.contains("Tiếng Việt có dấu 🚀"));
    }

    #[test]
    fn align_strips_orphaned_utf8_and_osc_and_csi() {
        // 3-byte UTF-8 'ế' = E1 BA BF; cut after first byte
        let broken_utf8 = [0xBA, 0xBF, b'O', b'K'];
        let s = align_replay_start(&broken_utf8);
        assert_eq!(&broken_utf8[s..], b"OK");

        // Orphaned OSC payload ending with BEL
        let broken_osc = b"title-fragment\x07HELLO";
        let s2 = align_replay_start(broken_osc);
        assert_eq!(&broken_osc[s2..], b"HELLO");

        // Orphaned OSC payload ending with ST (ESC \)
        let broken_st = b"payload\x1b\\WORLD";
        let s3 = align_replay_start(broken_st);
        assert_eq!(&broken_st[s3..], b"WORLD");

        // Orphaned CSI parameter tail
        let broken_csi = b"38;2;255;0;0mRED";
        let s4 = align_replay_start(broken_csi);
        assert_eq!(&broken_csi[s4..], b"RED");
    }

    #[test]
    fn tracks_alt_screen_transitions() {
        let mut rb = RingBuffer::new(MIN_RING_CAPACITY);
        rb.push(b"normal line\r\n");
        assert!(!rb.in_alt_screen());
        rb.push(b"\x1b[?1049hVIM_UI");
        assert!(rb.in_alt_screen());
        let (slice, _, _, _) = rb.slice_tail_lines(10, 4096);
        assert!(String::from_utf8_lossy(&slice).starts_with("\x1b[?1049h"));
        rb.push(b"\x1b[?1049lback");
        assert!(!rb.in_alt_screen());
    }
}
