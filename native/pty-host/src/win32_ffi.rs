//! Minimal Win32 FFI bindings (zero external crates).
//! Links only `kernel32.dll`, `advapi32.dll`, and `bcrypt.dll`.

#![allow(
    dead_code,
    non_camel_case_types,
    non_snake_case,
    clippy::upper_case_acronyms
)]

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::ptr::{null, null_mut};

pub type HANDLE = *mut c_void;
pub type HMODULE = *mut c_void;
pub type HPCON = *mut c_void;
pub type HWND = *mut c_void;
pub type BOOL = i32;
pub type DWORD = u32;
pub type WORD = u16;
pub type HRESULT = i32;
pub type ULONG_PTR = usize;
pub type SIZE_T = usize;

pub const INVALID_HANDLE_VALUE: HANDLE = -1isize as HANDLE;
pub const FALSE: BOOL = 0;
pub const TRUE: BOOL = 1;

// Pipe flags
pub const PIPE_ACCESS_DUPLEX: DWORD = 0x0000_0003;
pub const FILE_FLAG_FIRST_PIPE_INSTANCE: DWORD = 0x0008_0000;
pub const FILE_FLAG_OVERLAPPED: DWORD = 0x4000_0000;
pub const PIPE_TYPE_BYTE: DWORD = 0x0000_0000;
pub const PIPE_READMODE_BYTE: DWORD = 0x0000_0000;
pub const PIPE_WAIT: DWORD = 0x0000_0000;
pub const PIPE_REJECT_REMOTE_CLIENTS: DWORD = 0x0000_0008;

// Win32 error codes
pub const ERROR_SUCCESS: DWORD = 0;
pub const ERROR_ACCESS_DENIED: DWORD = 5;
pub const ERROR_BROKEN_PIPE: DWORD = 109;
pub const ERROR_MORE_DATA: DWORD = 234;
pub const ERROR_NO_DATA: DWORD = 232;
pub const ERROR_PIPE_CONNECTED: DWORD = 535;
pub const ERROR_PIPE_BUSY: DWORD = 231;
pub const ERROR_IO_PENDING: DWORD = 997;
pub const ERROR_OPERATION_ABORTED: DWORD = 995;
pub const ERROR_INSUFFICIENT_BUFFER: DWORD = 122;

// Wait constants
pub const WAIT_OBJECT_0: DWORD = 0;
pub const WAIT_TIMEOUT: DWORD = 0x0000_0102;
pub const INFINITE: DWORD = 0xFFFF_FFFF;

// Access rights
pub const TOKEN_QUERY: DWORD = 0x0008;
pub const PROCESS_QUERY_LIMITED_INFORMATION: DWORD = 0x1000;
pub const PROCESS_TERMINATE: DWORD = 0x0001;
pub const SYNCHRONIZE: DWORD = 0x0010_0000;
pub const HANDLE_FLAG_INHERIT: DWORD = 0x0000_0001;

// Token information classes
pub const TOKEN_USER_CLASS: DWORD = 1;
pub const TOKEN_INTEGRITY_LEVEL_CLASS: DWORD = 25;

// Integrity levels
pub const SECURITY_MANDATORY_LOW_RID: DWORD = 0x1000;
pub const SECURITY_MANDATORY_MEDIUM_RID: DWORD = 0x2000;
pub const SECURITY_MANDATORY_HIGH_RID: DWORD = 0x3000;
pub const SECURITY_MANDATORY_SYSTEM_RID: DWORD = 0x4000;

// SDDL
pub const SDDL_REVISION_1: DWORD = 1;

// LoadLibraryEx flags
pub const LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR: DWORD = 0x0000_0100;
pub const LOAD_LIBRARY_SEARCH_SYSTEM32: DWORD = 0x0000_0800;

// Process creation flags
pub const DETACHED_PROCESS: DWORD = 0x0000_0008;
pub const CREATE_NEW_PROCESS_GROUP: DWORD = 0x0000_0200;
pub const CREATE_UNICODE_ENVIRONMENT: DWORD = 0x0000_0400;
pub const EXTENDED_STARTUPINFO_PRESENT: DWORD = 0x0008_0000;
pub const CREATE_BREAKAWAY_FROM_JOB: DWORD = 0x0100_0000;
pub const CREATE_NO_WINDOW: DWORD = 0x0800_0000;

// STARTF flags
pub const STARTF_USESTDHANDLES: DWORD = 0x0000_0100;
pub const STARTF_USESHOWWINDOW: DWORD = 0x0000_0001;

// Std handles
pub const STD_INPUT_HANDLE: DWORD = (-10i32) as DWORD;
pub const STD_OUTPUT_HANDLE: DWORD = (-11i32) as DWORD;

// ProcThreadAttribute
pub const PROC_THREAD_ATTRIBUTE_HANDLE_LIST: usize = 0x0002_0002;
pub const PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE: usize = 0x0002_0016;

// Job Object constants
pub const JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS: DWORD = 9;
pub const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: DWORD = 0x0000_2000;

// BCrypt
pub const BCRYPT_USE_SYSTEM_PREFERRED_RNG: DWORD = 0x0000_0002;

#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct COORD {
    pub X: i16,
    pub Y: i16,
}

#[repr(C)]
pub struct SECURITY_ATTRIBUTES {
    pub nLength: DWORD,
    pub lpSecurityDescriptor: *mut c_void,
    pub bInheritHandle: BOOL,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct OVERLAPPED_ANONYMOUS {
    pub Offset: DWORD,
    pub OffsetHigh: DWORD,
}

#[repr(C)]
pub union OVERLAPPED_U {
    pub anon: OVERLAPPED_ANONYMOUS,
    pub Pointer: *mut c_void,
}

#[repr(C)]
pub struct OVERLAPPED {
    pub Internal: ULONG_PTR,
    pub InternalHigh: ULONG_PTR,
    pub u: OVERLAPPED_U,
    pub hEvent: HANDLE,
}

impl Default for OVERLAPPED {
    fn default() -> Self {
        unsafe { zeroed() }
    }
}

#[repr(C)]
pub struct STARTUPINFOW {
    pub cb: DWORD,
    pub lpReserved: *mut u16,
    pub lpDesktop: *mut u16,
    pub lpTitle: *mut u16,
    pub dwX: DWORD,
    pub dwY: DWORD,
    pub dwXSize: DWORD,
    pub dwYSize: DWORD,
    pub dwXCountChars: DWORD,
    pub dwYCountChars: DWORD,
    pub dwFillAttribute: DWORD,
    pub dwFlags: DWORD,
    pub wShowWindow: WORD,
    pub cbReserved2: WORD,
    pub lpReserved2: *mut u8,
    pub hStdInput: HANDLE,
    pub hStdOutput: HANDLE,
    pub hStdError: HANDLE,
}

#[repr(C)]
pub struct STARTUPINFOEXW {
    pub StartupInfo: STARTUPINFOW,
    pub lpAttributeList: *mut c_void,
}

#[repr(C)]
pub struct PROCESS_INFORMATION {
    pub hProcess: HANDLE,
    pub hThread: HANDLE,
    pub dwProcessId: DWORD,
    pub dwThreadId: DWORD,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SID_AND_ATTRIBUTES {
    pub Sid: *mut c_void,
    pub Attributes: DWORD,
}

#[repr(C)]
pub struct TOKEN_USER {
    pub User: SID_AND_ATTRIBUTES,
}

#[repr(C)]
pub struct TOKEN_MANDATORY_LABEL {
    pub Label: SID_AND_ATTRIBUTES,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct IO_COUNTERS {
    pub ReadOperationCount: u64,
    pub WriteOperationCount: u64,
    pub OtherOperationCount: u64,
    pub ReadTransferCount: u64,
    pub WriteTransferCount: u64,
    pub OtherTransferCount: u64,
}

#[repr(C)]
pub struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    pub PerProcessUserTimeLimit: i64,
    pub PerJobUserTimeLimit: i64,
    pub LimitFlags: DWORD,
    pub MinimumWorkingSetSize: SIZE_T,
    pub MaximumWorkingSetSize: SIZE_T,
    pub ActiveProcessLimit: DWORD,
    pub Affinity: ULONG_PTR,
    pub PriorityClass: DWORD,
    pub SchedulingClass: DWORD,
}

#[repr(C)]
pub struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    pub BasicLimitInformation: JOBOBJECT_BASIC_LIMIT_INFORMATION,
    pub IoInfo: IO_COUNTERS,
    pub ProcessMemoryLimit: SIZE_T,
    pub JobMemoryLimit: SIZE_T,
    pub PeakProcessMemoryUsed: SIZE_T,
    pub PeakJobMemoryUsed: SIZE_T,
}

#[repr(C)]
pub struct PROCESS_MEMORY_COUNTERS_EX {
    pub cb: DWORD,
    pub PageFaultCount: DWORD,
    pub PeakWorkingSetSize: SIZE_T,
    pub WorkingSetSize: SIZE_T,
    pub QuotaPeakPagedPoolUsage: SIZE_T,
    pub QuotaPagedPoolUsage: SIZE_T,
    pub QuotaPeakNonPagedPoolUsage: SIZE_T,
    pub QuotaNonPagedPoolUsage: SIZE_T,
    pub PagefileUsage: SIZE_T,
    pub PeakPagefileUsage: SIZE_T,
    pub PrivateUsage: SIZE_T,
}

#[link(name = "kernel32")]
extern "system" {
    pub fn GetLastError() -> DWORD;
    pub fn CloseHandle(hObject: HANDLE) -> BOOL;
    pub fn LocalFree(hMem: *mut c_void) -> *mut c_void;
    pub fn GetCurrentProcess() -> HANDLE;
    pub fn GetCurrentProcessId() -> DWORD;
    pub fn GetStdHandle(nStdHandle: DWORD) -> HANDLE;
    pub fn SetHandleInformation(hObject: HANDLE, dwMask: DWORD, dwFlags: DWORD) -> BOOL;
    pub fn GetModuleFileNameW(hModule: HMODULE, lpFilename: *mut u16, nSize: DWORD) -> DWORD;

    pub fn CreatePipe(
        hReadPipe: *mut HANDLE,
        hWritePipe: *mut HANDLE,
        lpPipeAttributes: *const SECURITY_ATTRIBUTES,
        nSize: DWORD,
    ) -> BOOL;
    pub fn CreateNamedPipeW(
        lpName: *const u16,
        dwOpenMode: DWORD,
        dwPipeMode: DWORD,
        nMaxInstances: DWORD,
        nOutBufferSize: DWORD,
        nInBufferSize: DWORD,
        nDefaultTimeOut: DWORD,
        lpSecurityAttributes: *const SECURITY_ATTRIBUTES,
    ) -> HANDLE;
    pub fn ConnectNamedPipe(hNamedPipe: HANDLE, lpOverlapped: *mut OVERLAPPED) -> BOOL;
    pub fn DisconnectNamedPipe(hNamedPipe: HANDLE) -> BOOL;
    pub fn FlushFileBuffers(hFile: HANDLE) -> BOOL;
    pub fn GetNamedPipeClientProcessId(Pipe: HANDLE, ClientProcessId: *mut DWORD) -> BOOL;

    pub fn ReadFile(
        hFile: HANDLE,
        lpBuffer: *mut c_void,
        nNumberOfBytesToRead: DWORD,
        lpNumberOfBytesRead: *mut DWORD,
        lpOverlapped: *mut OVERLAPPED,
    ) -> BOOL;
    pub fn WriteFile(
        hFile: HANDLE,
        lpBuffer: *const c_void,
        nNumberOfBytesToWrite: DWORD,
        lpNumberOfBytesWritten: *mut DWORD,
        lpOverlapped: *mut OVERLAPPED,
    ) -> BOOL;
    pub fn GetOverlappedResult(
        hFile: HANDLE,
        lpOverlapped: *const OVERLAPPED,
        lpNumberOfBytesTransferred: *mut DWORD,
        bWait: BOOL,
    ) -> BOOL;
    pub fn CancelIoEx(hFile: HANDLE, lpOverlapped: *const OVERLAPPED) -> BOOL;

    pub fn CreateEventW(
        lpEventAttributes: *const SECURITY_ATTRIBUTES,
        bManualReset: BOOL,
        bInitialState: BOOL,
        lpName: *const u16,
    ) -> HANDLE;
    pub fn SetEvent(hEvent: HANDLE) -> BOOL;
    pub fn ResetEvent(hEvent: HANDLE) -> BOOL;
    pub fn WaitForSingleObject(hHandle: HANDLE, dwMilliseconds: DWORD) -> DWORD;
    pub fn WaitForMultipleObjects(
        nCount: DWORD,
        lpHandles: *const HANDLE,
        bWaitAll: BOOL,
        dwMilliseconds: DWORD,
    ) -> DWORD;

    pub fn OpenProcess(
        dwDesiredAccess: DWORD,
        bInheritHandle: BOOL,
        dwProcessId: DWORD,
    ) -> HANDLE;
    pub fn GetExitCodeProcess(hProcess: HANDLE, lpExitCode: *mut DWORD) -> BOOL;
    pub fn TerminateProcess(hProcess: HANDLE, uExitCode: u32) -> BOOL;
    pub fn CreateProcessW(
        lpApplicationName: *const u16,
        lpCommandLine: *mut u16,
        lpProcessAttributes: *const SECURITY_ATTRIBUTES,
        lpThreadAttributes: *const SECURITY_ATTRIBUTES,
        bInheritHandles: BOOL,
        dwCreationFlags: DWORD,
        lpEnvironment: *const c_void,
        lpCurrentDirectory: *const u16,
        lpStartupInfo: *const STARTUPINFOW,
        lpProcessInformation: *mut PROCESS_INFORMATION,
    ) -> BOOL;
    pub fn InitializeProcThreadAttributeList(
        lpAttributeList: *mut c_void,
        dwAttributeCount: DWORD,
        dwFlags: DWORD,
        lpSize: *mut SIZE_T,
    ) -> BOOL;
    pub fn UpdateProcThreadAttribute(
        lpAttributeList: *mut c_void,
        dwFlags: DWORD,
        Attribute: usize,
        lpValue: *const c_void,
        cbSize: SIZE_T,
        lpPreviousValue: *mut c_void,
        lpReturnSize: *mut SIZE_T,
    ) -> BOOL;
    pub fn DeleteProcThreadAttributeList(lpAttributeList: *mut c_void);

    pub fn CreateJobObjectW(
        lpJobAttributes: *const SECURITY_ATTRIBUTES,
        lpName: *const u16,
    ) -> HANDLE;
    pub fn SetInformationJobObject(
        hJob: HANDLE,
        JobObjectInformationClass: DWORD,
        lpJobObjectInformation: *const c_void,
        cbJobObjectInformationLength: DWORD,
    ) -> BOOL;
    pub fn AssignProcessToJobObject(hJob: HANDLE, hProcess: HANDLE) -> BOOL;
    pub fn TerminateJobObject(hJob: HANDLE, uExitCode: u32) -> BOOL;

    pub fn LoadLibraryExW(
        lpLibFileName: *const u16,
        hFile: HANDLE,
        dwFlags: DWORD,
    ) -> HMODULE;
    pub fn GetModuleHandleW(lpModuleName: *const u16) -> HMODULE;
    pub fn GetProcAddress(hModule: HMODULE, lpProcName: *const u8) -> *const c_void;
    pub fn FreeLibrary(hLibModule: HMODULE) -> BOOL;

    pub fn K32GetProcessMemoryInfo(
        Process: HANDLE,
        ppsmemCounters: *mut PROCESS_MEMORY_COUNTERS_EX,
        cb: DWORD,
    ) -> BOOL;
}

#[link(name = "advapi32")]
extern "system" {
    pub fn OpenProcessToken(
        ProcessHandle: HANDLE,
        DesiredAccess: DWORD,
        TokenHandle: *mut HANDLE,
    ) -> BOOL;
    pub fn GetTokenInformation(
        TokenHandle: HANDLE,
        TokenInformationClass: DWORD,
        TokenInformation: *mut c_void,
        TokenInformationLength: DWORD,
        ReturnLength: *mut DWORD,
    ) -> BOOL;
    pub fn ConvertSidToStringSidW(Sid: *mut c_void, StringSid: *mut *mut u16) -> BOOL;
    pub fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
        StringSecurityDescriptor: *const u16,
        StringSDRevision: DWORD,
        SecurityDescriptor: *mut *mut c_void,
        SecurityDescriptorSize: *mut DWORD,
    ) -> BOOL;
    pub fn GetSidSubAuthorityCount(pSid: *mut c_void) -> *mut u8;
    pub fn GetSidSubAuthority(pSid: *mut c_void, nSubAuthority: DWORD) -> *mut DWORD;
}

#[link(name = "bcrypt")]
extern "system" {
    pub fn BCryptGenRandom(
        hAlgorithm: *mut c_void,
        pbBuffer: *mut u8,
        cbBuffer: DWORD,
        dwFlags: DWORD,
    ) -> i32;
}

/// Safe RAII wrapper for Win32 HANDLEs.
pub struct OwnedHandle(pub HANDLE);

unsafe impl Send for OwnedHandle {}
unsafe impl Sync for OwnedHandle {}

impl OwnedHandle {
    pub fn is_valid(&self) -> bool {
        !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE
    }
    pub fn raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if self.is_valid() {
            unsafe {
                CloseHandle(self.0);
            }
            self.0 = null_mut();
        }
    }
}

pub fn to_wide_nul(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn from_wide_ptr(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let mut len = 0usize;
    unsafe {
        while *p.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, len))
    }
}

pub fn gen_random_bytes(out: &mut [u8]) -> Result<(), String> {
    let status = unsafe {
        BCryptGenRandom(
            null_mut(),
            out.as_mut_ptr(),
            out.len() as DWORD,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != 0 {
        return Err(format!("BCryptGenRandom failed: 0x{status:08x}"));
    }
    Ok(())
}

pub fn get_process_sid_and_il(pid: Option<DWORD>) -> Result<(String, DWORD), String> {
    let proc_handle = match pid {
        Some(id) => {
            let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id) };
            if h.is_null() {
                return Err(format!("OpenProcess({id}) failed: {}", unsafe { GetLastError() }));
            }
            OwnedHandle(h)
        }
        None => OwnedHandle(null_mut()),
    };
    let h_proc = match pid {
        Some(_) => proc_handle.raw(),
        None => unsafe { GetCurrentProcess() },
    };

    let mut raw_token: HANDLE = null_mut();
    if unsafe { OpenProcessToken(h_proc, TOKEN_QUERY, &mut raw_token) } == 0 {
        return Err(format!("OpenProcessToken failed: {}", unsafe { GetLastError() }));
    }
    let token = OwnedHandle(raw_token);

    // Query TokenUser
    let mut user_len: DWORD = 0;
    unsafe {
        GetTokenInformation(token.raw(), TOKEN_USER_CLASS, null_mut(), 0, &mut user_len);
    }
    if user_len == 0 {
        return Err(format!("GetTokenInformation(TokenUser) size failed: {}", unsafe {
            GetLastError()
        }));
    }
    let mut user_buf = vec![0u64; (user_len as usize).div_ceil(8)];
    if unsafe {
        GetTokenInformation(
            token.raw(),
            TOKEN_USER_CLASS,
            user_buf.as_mut_ptr() as *mut c_void,
            user_len,
            &mut user_len,
        )
    } == 0
    {
        return Err(format!("GetTokenInformation(TokenUser) failed: {}", unsafe {
            GetLastError()
        }));
    }
    let tu = unsafe { &*(user_buf.as_ptr() as *const TOKEN_USER) };
    let mut sid_str_ptr: *mut u16 = null_mut();
    if unsafe { ConvertSidToStringSidW(tu.User.Sid, &mut sid_str_ptr) } == 0 {
        return Err(format!("ConvertSidToStringSidW failed: {}", unsafe { GetLastError() }));
    }
    let sid_string = from_wide_ptr(sid_str_ptr);
    unsafe {
        LocalFree(sid_str_ptr as *mut c_void);
    }

    // Query TokenIntegrityLevel
    let mut il_len: DWORD = 0;
    unsafe {
        GetTokenInformation(
            token.raw(),
            TOKEN_INTEGRITY_LEVEL_CLASS,
            null_mut(),
            0,
            &mut il_len,
        );
    }
    if il_len == 0 {
        return Err(format!("GetTokenInformation(IL) size failed: {}", unsafe {
            GetLastError()
        }));
    }
    let mut il_buf = vec![0u64; (il_len as usize).div_ceil(8)];
    if unsafe {
        GetTokenInformation(
            token.raw(),
            TOKEN_INTEGRITY_LEVEL_CLASS,
            il_buf.as_mut_ptr() as *mut c_void,
            il_len,
            &mut il_len,
        )
    } == 0
    {
        return Err(format!("GetTokenInformation(IL) failed: {}", unsafe { GetLastError() }));
    }
    let tml = unsafe { &*(il_buf.as_ptr() as *const TOKEN_MANDATORY_LABEL) };
    let il_rid = unsafe {
        let count_ptr = GetSidSubAuthorityCount(tml.Label.Sid);
        if count_ptr.is_null() || *count_ptr == 0 {
            0
        } else {
            *GetSidSubAuthority(tml.Label.Sid, (*count_ptr - 1) as DWORD)
        }
    };

    Ok((sid_string, il_rid))
}

pub fn build_pipe_sddl(user_sid: &str, il_rid: DWORD) -> String {
    let label = if il_rid >= SECURITY_MANDATORY_HIGH_RID {
        "HI"
    } else {
        "ME"
    };
    // Protected DACL granting full access ONLY to current user SID,
    // plus Mandatory Label blocking lower-IL writes (UIPI + Low-IL sandbox isolation).
    format!("D:P(A;;GA;;;{user_sid})S:(ML;;NW;;;{label})")
}

pub fn sddl_to_security_descriptor(sddl: &str) -> Result<*mut c_void, String> {
    let w = to_wide_nul(sddl);
    let mut sd: *mut c_void = null_mut();
    let ok = unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            w.as_ptr(),
            SDDL_REVISION_1,
            &mut sd,
            null_mut(),
        )
    };
    if ok == 0 || sd.is_null() {
        return Err(format!(
            "ConvertStringSecurityDescriptorToSecurityDescriptorW failed: {}",
            unsafe { GetLastError() }
        ));
    }
    Ok(sd)
}

pub fn create_kill_on_close_job() -> Result<OwnedHandle, String> {
    let h = unsafe { CreateJobObjectW(null(), null()) };
    if h.is_null() {
        return Err(format!("CreateJobObjectW failed: {}", unsafe { GetLastError() }));
    }
    let owned = OwnedHandle(h);
    let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let ok = unsafe {
        SetInformationJobObject(
            owned.raw(),
            JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS,
            &info as *const _ as *const c_void,
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as DWORD,
        )
    };
    if ok == 0 {
        return Err(format!("SetInformationJobObject failed: {}", unsafe { GetLastError() }));
    }
    Ok(owned)
}

pub fn get_self_exe_path() -> Result<String, String> {
    let mut buf = vec![0u16; 32768];
    let len = unsafe { GetModuleFileNameW(null_mut(), buf.as_mut_ptr(), buf.len() as DWORD) };
    if len == 0 {
        return Err(format!("GetModuleFileNameW failed: {}", unsafe { GetLastError() }));
    }
    Ok(String::from_utf16_lossy(&buf[..len as usize]))
}

pub fn get_self_private_bytes() -> u64 {
    let mut counters: PROCESS_MEMORY_COUNTERS_EX = unsafe { zeroed() };
    counters.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as DWORD;
    let ok = unsafe {
        K32GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut counters,
            counters.cb,
        )
    };
    if ok != 0 {
        counters.PrivateUsage as u64
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win32_struct_layouts_x64() {
        assert_eq!(size_of::<COORD>(), 4);
        assert_eq!(size_of::<SECURITY_ATTRIBUTES>(), 24);
        assert_eq!(size_of::<OVERLAPPED>(), 32);
        assert_eq!(size_of::<STARTUPINFOW>(), 104);
        assert_eq!(size_of::<STARTUPINFOEXW>(), 112);
        assert_eq!(size_of::<PROCESS_INFORMATION>(), 24);
        assert_eq!(size_of::<JOBOBJECT_BASIC_LIMIT_INFORMATION>(), 64);
        assert_eq!(size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>(), 144);
        assert_eq!(size_of::<PROCESS_MEMORY_COUNTERS_EX>(), 80);
    }

    #[test]
    fn sddl_enforces_protected_dacl_and_uipi_label() {
        let med = build_pipe_sddl("S-1-5-21-100-200-300-1001", SECURITY_MANDATORY_MEDIUM_RID);
        assert_eq!(med, "D:P(A;;GA;;;S-1-5-21-100-200-300-1001)S:(ML;;NW;;;ME)");
        let high = build_pipe_sddl("S-1-5-21-100-200-300-1001", SECURITY_MANDATORY_HIGH_RID);
        assert_eq!(high, "D:P(A;;GA;;;S-1-5-21-100-200-300-1001)S:(ML;;NW;;;HI)");

        let sd = sddl_to_security_descriptor(&med).expect("SDDL should compile on Windows");
        unsafe {
            LocalFree(sd);
        }
    }

    #[test]
    fn current_process_token_readable() {
        let (sid, il) = get_process_sid_and_il(None).expect("current token query");
        assert!(sid.starts_with("S-1-"));
        assert!(il >= SECURITY_MANDATORY_MEDIUM_RID);
    }
}
