//! Dynamic ConPTY loader preferring bundled `resources/conpty/conpty.dll`
//! with safe `LoadLibraryExW` search flags, plus `kernel32.dll` (`system-conpty`) fallback.

use std::collections::BTreeMap;
use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};

use crate::win32_ffi::*;

pub type FnCreatePseudoConsole =
    unsafe extern "system" fn(COORD, HANDLE, HANDLE, DWORD, *mut HPCON) -> HRESULT;
pub type FnResizePseudoConsole = unsafe extern "system" fn(HPCON, COORD) -> HRESULT;
pub type FnClosePseudoConsole = unsafe extern "system" fn(HPCON);
pub type FnReleasePseudoConsole = unsafe extern "system" fn(HPCON) -> HRESULT;

pub struct ConptyApi {
    _module: HMODULE,
    pub create: FnCreatePseudoConsole,
    pub resize: FnResizePseudoConsole,
    pub close: FnClosePseudoConsole,
    pub release: Option<FnReleasePseudoConsole>,
    pub runtime: String,
    pub binary_path: Option<String>,
    pub fallback_reason: Option<String>,
}

unsafe impl Send for ConptyApi {}
unsafe impl Sync for ConptyApi {}

impl ConptyApi {
    pub fn load(conpty_dir: Option<&Path>) -> Result<Self, String> {
        let mut fallback_reason: Option<String> = None;

        // 1. Try bundled `conpty.dll` using restricted DLL search order (prevents DLL hijacking)
        let candidate_dirs = collect_conpty_candidates(conpty_dir);
        for dir in candidate_dirs {
            let dll_path = dir.join("conpty.dll");
            let open_console_path = dir.join("OpenConsole.exe");
            if !dll_path.is_file() || !open_console_path.is_file() {
                continue;
            }
            let wide_dll = to_wide_nul(&dll_path.to_string_lossy());
            let hmod = unsafe {
                LoadLibraryExW(
                    wide_dll.as_ptr(),
                    null_mut(),
                    LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
                )
            };
            if hmod.is_null() {
                fallback_reason = Some(format!(
                    "LoadLibraryExW({}) failed: {}",
                    dll_path.display(),
                    unsafe { GetLastError() }
                ));
                continue;
            }
            unsafe {
                let p_create = GetProcAddress(hmod, c"ConptyCreatePseudoConsole".as_ptr() as *const u8);
                let p_resize = GetProcAddress(hmod, c"ConptyResizePseudoConsole".as_ptr() as *const u8);
                let p_close = GetProcAddress(hmod, c"ConptyClosePseudoConsole".as_ptr() as *const u8);
                let p_release = GetProcAddress(hmod, c"ConptyReleasePseudoConsole".as_ptr() as *const u8);
                if !p_create.is_null() && !p_resize.is_null() && !p_close.is_null() {
                    return Ok(Self {
                        _module: hmod,
                        create: std::mem::transmute::<*const c_void, FnCreatePseudoConsole>(p_create),
                        resize: std::mem::transmute::<*const c_void, FnResizePseudoConsole>(p_resize),
                        close: std::mem::transmute::<*const c_void, FnClosePseudoConsole>(p_close),
                        release: if p_release.is_null() {
                            None
                        } else {
                            Some(std::mem::transmute::<*const c_void, FnReleasePseudoConsole>(
                                p_release,
                            ))
                        },
                        runtime: "bundled-conpty-dll".to_string(),
                        binary_path: Some(dll_path.to_string_lossy().into_owned()),
                        fallback_reason: None,
                    });
                }
                FreeLibrary(hmod);
                fallback_reason = Some(format!(
                    "Missing Conpty* exports in {}",
                    dll_path.display()
                ));
            }
        }

        if fallback_reason.is_none() {
            fallback_reason = Some("Bundled conpty.dll / OpenConsole.exe not found".to_string());
        }

        // 2. Fallback to inbox Windows `kernel32.dll` ConPTY (`system-conpty`)
        unsafe {
            let k32_name = to_wide_nul("kernel32.dll");
            let k32 = GetModuleHandleW(k32_name.as_ptr());
            if k32.is_null() {
                return Err("kernel32.dll handle unavailable".to_string());
            }
            let p_create = GetProcAddress(k32, c"CreatePseudoConsole".as_ptr() as *const u8);
            let p_resize = GetProcAddress(k32, c"ResizePseudoConsole".as_ptr() as *const u8);
            let p_close = GetProcAddress(k32, c"ClosePseudoConsole".as_ptr() as *const u8);
            if p_create.is_null() || p_resize.is_null() || p_close.is_null() {
                return Err("System ConPTY exports unavailable in kernel32.dll".to_string());
            }
            Ok(Self {
                _module: null_mut(),
                create: std::mem::transmute::<*const c_void, FnCreatePseudoConsole>(p_create),
                resize: std::mem::transmute::<*const c_void, FnResizePseudoConsole>(p_resize),
                close: std::mem::transmute::<*const c_void, FnClosePseudoConsole>(p_close),
                release: None,
                runtime: "system-conpty".to_string(),
                binary_path: None,
                fallback_reason,
            })
        }
    }
}

fn collect_conpty_candidates(explicit: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(d) = explicit {
        dirs.push(d.to_path_buf());
    }
    if let Ok(exe) = get_self_exe_path() {
        if let Some(parent) = Path::new(&exe).parent() {
            // resources/pty-host/termi-pty-host.exe -> resources/conpty
            if let Some(res_dir) = parent.parent() {
                dirs.push(res_dir.join("conpty"));
            }
            dirs.push(parent.join("conpty"));
        }
    }
    dirs
}

/// Escapes a single argument using standard Windows CommandLineToArgvW rules.
pub fn quote_win_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| c == ' ' || c == '\t' || c == '"') {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                out.extend(std::iter::repeat_n('\\', backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.extend(std::iter::repeat_n('\\', backslashes));
                out.push(ch);
                backslashes = 0;
            }
        }
    }
    out.extend(std::iter::repeat_n('\\', backslashes * 2));
    out.push('"');
    out
}

pub fn build_command_line(executable: &str, args: &[String]) -> String {
    let mut parts = Vec::with_capacity(1 + args.len());
    parts.push(quote_win_arg(executable));
    for a in args {
        parts.push(quote_win_arg(a));
    }
    parts.join(" ")
}

/// Builds a double-null-terminated UTF-16LE Windows environment block,
/// sorted case-insensitively as required by `CreateProcessW`.
pub fn build_env_block(env_map: &BTreeMap<String, String>) -> Vec<u16> {
    let mut pairs: Vec<(String, String)> = env_map
        .iter()
        .filter(|(k, _)| !k.is_empty() && !k.contains('\0') && !k.contains('='))
        .map(|(k, v)| (k.clone(), v.replace('\0', "")))
        .collect();
    pairs.sort_by_key(|a| a.0.to_ascii_uppercase());

    let mut block = Vec::new();
    for (k, v) in pairs {
        for u in k.encode_utf16() {
            block.push(u);
        }
        block.push(b'=' as u16);
        for u in v.encode_utf16() {
            block.push(u);
        }
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    block
}

pub struct SpawnedConpty {
    pub hpcon: HPCON,
    pub h_pipe_in_write: OwnedHandle,
    pub h_pipe_out_read: OwnedHandle,
    pub h_process: OwnedHandle,
    pub h_job: OwnedHandle,
    pub pid: u32,
}

pub fn spawn_conpty_process(
    api: &ConptyApi,
    executable: &str,
    args: &[String],
    cwd: &str,
    env_map: &BTreeMap<String, String>,
    cols: i16,
    rows: i16,
) -> Result<SpawnedConpty, String> {
    let mut h_pty_in_read: HANDLE = null_mut();
    let mut h_pty_in_write: HANDLE = null_mut();
    let mut h_pty_out_read: HANDLE = null_mut();
    let mut h_pty_out_write: HANDLE = null_mut();

    let sa = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as DWORD,
        lpSecurityDescriptor: null_mut(),
        bInheritHandle: FALSE,
    };

    if unsafe { CreatePipe(&mut h_pty_in_read, &mut h_pty_in_write, &sa, 64 * 1024) } == 0 {
        return Err(format!("CreatePipe(in) failed: {}", unsafe { GetLastError() }));
    }
    let pty_in_read = OwnedHandle(h_pty_in_read);
    let pty_in_write = OwnedHandle(h_pty_in_write);

    if unsafe { CreatePipe(&mut h_pty_out_read, &mut h_pty_out_write, &sa, 64 * 1024) } == 0 {
        return Err(format!("CreatePipe(out) failed: {}", unsafe { GetLastError() }));
    }
    let pty_out_read = OwnedHandle(h_pty_out_read);
    let pty_out_write = OwnedHandle(h_pty_out_write);

    let size = COORD {
        X: cols.clamp(10, 500),
        Y: rows.clamp(4, 200),
    };
    let mut hpcon: HPCON = null_mut();
    let hr = unsafe {
        (api.create)(
            size,
            pty_in_read.raw(),
            pty_out_write.raw(),
            0,
            &mut hpcon,
        )
    };
    if hr < 0 || hpcon.is_null() {
        return Err(format!(
            "CreatePseudoConsole failed: HRESULT 0x{:08x}",
            hr as u32
        ));
    }

    // Keep child-side pipe ends open until AFTER CreateProcessW (matching node-pty conpty.cc)
    // so OpenConsole.exe never races a prematurely closed pseudoconsole input handle.

    // Create dedicated session Job Object with KILL_ON_JOB_CLOSE
    let job = create_kill_on_close_job().inspect_err(|_| unsafe {
        (api.close)(hpcon);
    })?;

    // Initialize PROC_THREAD_ATTRIBUTE_LIST with HPCON
    let mut attr_size: SIZE_T = 0;
    unsafe {
        InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut attr_size);
    }
    let mut attr_buf = vec![0u64; attr_size.div_ceil(8)];
    let attr_list = attr_buf.as_mut_ptr() as *mut c_void;
    if unsafe { InitializeProcThreadAttributeList(attr_list, 1, 0, &mut attr_size) } == 0 {
        unsafe {
            (api.close)(hpcon);
        }
        return Err(format!(
            "InitializeProcThreadAttributeList failed: {}",
            unsafe { GetLastError() }
        ));
    }

    let update_ok = unsafe {
        UpdateProcThreadAttribute(
            attr_list,
            0,
            PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
            hpcon,
            size_of::<HPCON>(),
            null_mut(),
            null_mut(),
        )
    };
    if update_ok == 0 {
        unsafe {
            DeleteProcThreadAttributeList(attr_list);
            (api.close)(hpcon);
        }
        return Err(format!("UpdateProcThreadAttribute failed: {}", unsafe {
            GetLastError()
        }));
    }

    let mut si_ex: STARTUPINFOEXW = unsafe { zeroed() };
    si_ex.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as DWORD;
    si_ex.StartupInfo.dwFlags |= STARTF_USESTDHANDLES;
    si_ex.StartupInfo.hStdInput = null_mut();
    si_ex.StartupInfo.hStdOutput = null_mut();
    si_ex.StartupInfo.hStdError = null_mut();
    si_ex.lpAttributeList = attr_list;

    let cmd_str = build_command_line(executable, args);
    let mut cmd_wide = to_wide_nul(&cmd_str);
    let cwd_wide = if cwd.trim().is_empty() {
        None
    } else {
        Some(to_wide_nul(cwd))
    };
    let env_block = if env_map.is_empty() {
        None
    } else {
        Some(build_env_block(env_map))
    };

    let mut pi: PROCESS_INFORMATION = unsafe { zeroed() };
    let created = unsafe {
        CreateProcessW(
            null(),
            cmd_wide.as_mut_ptr(),
            null(),
            null(),
            FALSE,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            env_block
                .as_ref()
                .map(|b| b.as_ptr() as *const c_void)
                .unwrap_or(null()),
            cwd_wide
                .as_ref()
                .map(|c| c.as_ptr())
                .unwrap_or(null()),
            &si_ex.StartupInfo,
            &mut pi,
        )
    };

    unsafe {
        DeleteProcThreadAttributeList(attr_list);
    }

    if created == 0 {
        let err = unsafe { GetLastError() };
        unsafe {
            (api.close)(hpcon);
        }
        return Err(format!("CreateProcessW({executable}) failed: {err}"));
    }

    let h_process = OwnedHandle(pi.hProcess);
    let _h_thread = OwnedHandle(pi.hThread);

    // Now safe to close child-side pipe ends after CreateProcessW attached the pseudoconsole
    drop(pty_in_read);
    drop(pty_out_write);

    // Assign process to its own Kill-on-Close Job Object (guarantees 0 orphan tree)
    let _ = unsafe { AssignProcessToJobObject(job.raw(), h_process.raw()) };

    Ok(SpawnedConpty {
        hpcon,
        h_pipe_in_write: pty_in_write,
        h_pipe_out_read: pty_out_read,
        h_process,
        h_job: job,
        pid: pi.dwProcessId,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win_arg_quoting_rules() {
        assert_eq!(quote_win_arg("pwsh.exe"), "pwsh.exe");
        assert_eq!(
            quote_win_arg(r"C:\Program Files\PowerShell\7\pwsh.exe"),
            r#""C:\Program Files\PowerShell\7\pwsh.exe""#
        );
        assert_eq!(quote_win_arg(r#"a"b\c\"#), r#""a\"b\c\\""#);
    }
}
