#![cfg_attr(not(test), windows_subsystem = "windows")]

mod conpty;
mod crypto_hmac;
mod pipe_server;
mod protocol;
mod ring_buffer;
mod session;
mod win32_ffi;

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::ptr::{null, null_mut};

use crypto_hmac::secure_zero;
use pipe_server::{run_pipe_server, HostConfig};
use win32_ffi::*;

struct Args {
    daemonize: bool,
    breakaway_flag: bool,
    pipe_name: String,
    conpty_dir: Option<String>,
    meta_path: Option<String>,
}

fn parse_args() -> Result<Args, String> {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    let mut daemonize = false;
    let mut serve = false;
    let mut breakaway_flag = false;
    let mut pipe_name = String::new();
    let mut conpty_dir = None;
    let mut meta_path = None;

    let mut i = 0;
    while i < raw.len() {
        match raw[i].as_str() {
            "--daemonize" => daemonize = true,
            "--serve" => serve = true,
            "--breakaway-ok" => breakaway_flag = true,
            "--pipe" => {
                i += 1;
                pipe_name = raw.get(i).cloned().unwrap_or_default();
            }
            "--conpty-dir" => {
                i += 1;
                conpty_dir = raw.get(i).cloned();
            }
            "--meta" => {
                i += 1;
                meta_path = raw.get(i).cloned();
            }
            _ => {}
        }
        i += 1;
    }

    if !daemonize && !serve {
        return Err("missing mode flag (--daemonize or --serve)".to_string());
    }
    if !pipe_name.starts_with(r"\\.\pipe\termi-pty-") {
        return Err(format!("invalid pipe name: {pipe_name}"));
    }

    Ok(Args {
        daemonize,
        breakaway_flag,
        pipe_name,
        conpty_dir,
        meta_path,
    })
}

fn read_exact_token_from_stdin() -> Result<[u8; 32], String> {
    let h_in = unsafe { GetStdHandle(STD_INPUT_HANDLE) };
    if h_in.is_null() || h_in == INVALID_HANDLE_VALUE {
        return Err("stdin handle unavailable".to_string());
    }
    let mut token = [0u8; 32];
    let mut off = 0usize;
    while off < 32 {
        let mut n: DWORD = 0;
        let ok = unsafe {
            ReadFile(
                h_in,
                token[off..].as_mut_ptr() as *mut c_void,
                (32 - off) as DWORD,
                &mut n,
                null_mut(),
            )
        };
        if ok == 0 || n == 0 {
            secure_zero(&mut token);
            return Err("failed to read 32-byte auth token from stdin".to_string());
        }
        off += n as usize;
    }
    unsafe {
        CloseHandle(h_in);
    }
    Ok(token)
}

fn write_stdout_line(s: &str) {
    let h_out = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
    if h_out.is_null() || h_out == INVALID_HANDLE_VALUE {
        return;
    }
    let line = format!("{s}\n");
    let mut n: DWORD = 0;
    unsafe {
        WriteFile(
            h_out,
            line.as_ptr() as *const c_void,
            line.len() as DWORD,
            &mut n,
            null_mut(),
        );
    }
}

fn run_daemonize(args: &Args, mut token: [u8; 32]) -> Result<(), String> {
    let self_exe = get_self_exe_path()?;

    let sa = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as DWORD,
        lpSecurityDescriptor: null_mut(),
        bInheritHandle: TRUE,
    };
    let mut child_in_read: HANDLE = null_mut();
    let mut child_in_write: HANDLE = null_mut();
    if unsafe { CreatePipe(&mut child_in_read, &mut child_in_write, &sa, 64) } == 0 {
        secure_zero(&mut token);
        return Err(format!("CreatePipe for child token failed: {}", unsafe {
            GetLastError()
        }));
    }
    let h_in_read = OwnedHandle(child_in_read);
    let h_in_write = OwnedHandle(child_in_write);
    unsafe {
        SetHandleInformation(h_in_write.raw(), HANDLE_FLAG_INHERIT, 0);
    }

    let mut child_args = vec!["--serve".to_string(), "--pipe".to_string(), args.pipe_name.clone()];
    if let Some(d) = &args.conpty_dir {
        child_args.push("--conpty-dir".to_string());
        child_args.push(d.clone());
    }
    if let Some(m) = &args.meta_path {
        child_args.push("--meta".to_string());
        child_args.push(m.clone());
    }

    let spawn_with_flags = |flags: DWORD, extra_args: &[String]| -> Result<PROCESS_INFORMATION, DWORD> {
        let mut all_args = child_args.clone();
        all_args.extend_from_slice(extra_args);
        let cmd = conpty::build_command_line(&self_exe, &all_args);
        let mut cmd_wide = to_wide_nul(&cmd);

        // Explicitly allowlist ONLY the anonymous stdin token pipe handle so zero
        // parent stdout/stderr/IPC handles leak into the detached daemon process.
        let mut attr_size: SIZE_T = 0;
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut attr_size);
        }
        let mut attr_buf = vec![0u8; attr_size];
        let attr_list = attr_buf.as_mut_ptr() as *mut c_void;
        if unsafe { InitializeProcThreadAttributeList(attr_list, 1, 0, &mut attr_size) } == 0 {
            return Err(unsafe { GetLastError() });
        }
        let mut inherit_handles = [h_in_read.raw()];
        let upd_ok = unsafe {
            UpdateProcThreadAttribute(
                attr_list,
                0,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                inherit_handles.as_mut_ptr() as *mut c_void,
                size_of::<HANDLE>(),
                null_mut(),
                null_mut(),
            )
        };
        if upd_ok == 0 {
            let err = unsafe { GetLastError() };
            unsafe { DeleteProcThreadAttributeList(attr_list) };
            return Err(err);
        }

        let mut si_ex: STARTUPINFOEXW = unsafe { zeroed() };
        si_ex.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as DWORD;
        si_ex.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si_ex.StartupInfo.hStdInput = h_in_read.raw();
        si_ex.StartupInfo.hStdOutput = null_mut();
        si_ex.StartupInfo.hStdError = null_mut();
        si_ex.lpAttributeList = attr_list;

        let mut pi: PROCESS_INFORMATION = unsafe { zeroed() };
        let ok = unsafe {
            CreateProcessW(
                null(),
                cmd_wide.as_mut_ptr(),
                null(),
                null(),
                TRUE,
                flags | EXTENDED_STARTUPINFO_PRESENT,
                null(),
                null(),
                &si_ex.StartupInfo,
                &mut pi,
            )
        };
        let err = unsafe { GetLastError() };
        unsafe { DeleteProcThreadAttributeList(attr_list) };
        if ok != 0 {
            Ok(pi)
        } else {
            Err(err)
        }
    };

    let base_flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW;
    let (pi, breakaway_supported) = match spawn_with_flags(
        base_flags | CREATE_BREAKAWAY_FROM_JOB,
        &["--breakaway-ok".to_string()],
    ) {
        Ok(pi) => (pi, true),
        Err(ERROR_ACCESS_DENIED) => {
            // Host OS / MSIX container forbids breakaway from job — retry cleanly inside job
            let pi = spawn_with_flags(base_flags, &[]).map_err(|e| {
                secure_zero(&mut token);
                format!("CreateProcessW(--serve fallback) failed: {e}")
            })?;
            (pi, false)
        }
        Err(e) => {
            secure_zero(&mut token);
            return Err(format!("CreateProcessW(--serve) failed: {e}"));
        }
    };

    // Write the 32-byte token into the child's anonymous stdin pipe (never argv/env)
    let mut written: DWORD = 0;
    let wr_ok = unsafe {
        WriteFile(
            h_in_write.raw(),
            token.as_ptr() as *const c_void,
            32,
            &mut written,
            null_mut(),
        )
    };
    secure_zero(&mut token);
    drop(h_in_write);
    drop(h_in_read);
    let child_pid = pi.dwProcessId;
    let _ = OwnedHandle(pi.hThread);
    let _ = OwnedHandle(pi.hProcess);
    if wr_ok == 0 || written != 32 {
        return Err("failed to send 32-byte auth token to child host".to_string());
    }

    write_stdout_line(&format!(
        r#"{{"pid":{child_pid},"breakawaySupported":{breakaway_supported}}}"#
    ));
    Ok(())
}

fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            write_stdout_line(&format!(r#"{{"error":"{}"}}"#, e.replace('"', "'")));
            std::process::exit(2);
        }
    };

    let token = match read_exact_token_from_stdin() {
        Ok(t) => t,
        Err(e) => {
            write_stdout_line(&format!(r#"{{"error":"{}"}}"#, e.replace('"', "'")));
            std::process::exit(3);
        }
    };

    if args.daemonize {
        if let Err(e) = run_daemonize(&args, token) {
            write_stdout_line(&format!(r#"{{"error":"{}"}}"#, e.replace('"', "'")));
            std::process::exit(4);
        }
        return;
    }

    let cfg = HostConfig {
        pipe_name: args.pipe_name,
        conpty_dir: args.conpty_dir,
        meta_path: args.meta_path,
        auth_token: token,
        breakaway_supported: args.breakaway_flag,
    };
    if let Err(_e) = run_pipe_server(cfg) {
        std::process::exit(5);
    }
}
