use std::env;
use std::fs;
use std::path::PathBuf;

fn push_u16(buf: &mut Vec<u8>, v: u16) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn push_u32(buf: &mut Vec<u8>, v: u32) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn align4(buf: &mut Vec<u8>) {
    while !buf.len().is_multiple_of(4) {
        buf.push(0);
    }
}

fn push_wstr_nul(buf: &mut Vec<u8>, s: &str) {
    for u in s.encode_utf16() {
        push_u16(buf, u);
    }
    push_u16(buf, 0);
}

fn build_string_entry(key: &str, value: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let len_pos = out.len();
    push_u16(&mut out, 0); // wLength placeholder
    let val_utf16_len = (value.encode_utf16().count() + 1) as u16;
    push_u16(&mut out, val_utf16_len); // wValueLength in WORDs
    push_u16(&mut out, 1); // wType = text
    push_wstr_nul(&mut out, key);
    align4(&mut out);
    push_wstr_nul(&mut out, value);
    let total = out.len() as u16;
    out[len_pos..len_pos + 2].copy_from_slice(&total.to_le_bytes());
    out
}

fn build_string_table(lang_codepage: &str, entries: &[(&str, &str)]) -> Vec<u8> {
    let mut out = Vec::new();
    let len_pos = out.len();
    push_u16(&mut out, 0);
    push_u16(&mut out, 0);
    push_u16(&mut out, 1);
    push_wstr_nul(&mut out, lang_codepage);
    align4(&mut out);
    for (k, v) in entries {
        align4(&mut out);
        out.extend_from_slice(&build_string_entry(k, v));
    }
    let total = out.len() as u16;
    out[len_pos..len_pos + 2].copy_from_slice(&total.to_le_bytes());
    out
}

fn build_string_file_info(lang_codepage: &str, entries: &[(&str, &str)]) -> Vec<u8> {
    let mut out = Vec::new();
    let len_pos = out.len();
    push_u16(&mut out, 0);
    push_u16(&mut out, 0);
    push_u16(&mut out, 1);
    push_wstr_nul(&mut out, "StringFileInfo");
    align4(&mut out);
    out.extend_from_slice(&build_string_table(lang_codepage, entries));
    let total = out.len() as u16;
    out[len_pos..len_pos + 2].copy_from_slice(&total.to_le_bytes());
    out
}

fn build_var_file_info() -> Vec<u8> {
    let mut var_entry = Vec::new();
    let vlen_pos = var_entry.len();
    push_u16(&mut var_entry, 0);
    push_u16(&mut var_entry, 4); // 4 bytes (DWORD)
    push_u16(&mut var_entry, 0); // binary
    push_wstr_nul(&mut var_entry, "Translation");
    align4(&mut var_entry);
    push_u32(&mut var_entry, 0x04B0_0409); // en-US (0x0409), Unicode (0x04B0)
    let vtotal = var_entry.len() as u16;
    var_entry[vlen_pos..vlen_pos + 2].copy_from_slice(&vtotal.to_le_bytes());

    let mut out = Vec::new();
    let len_pos = out.len();
    push_u16(&mut out, 0);
    push_u16(&mut out, 0);
    push_u16(&mut out, 1);
    push_wstr_nul(&mut out, "VarFileInfo");
    align4(&mut out);
    out.extend_from_slice(&var_entry);
    let total = out.len() as u16;
    out[len_pos..len_pos + 2].copy_from_slice(&total.to_le_bytes());
    out
}

fn build_vs_version_info(major: u16, minor: u16, patch: u16, build: u16, product_ver: &str) -> Vec<u8> {
    let file_ver_str = format!("{major}.{minor}.{patch}.{build}");
    let mut fixed = Vec::with_capacity(52);
    push_u32(&mut fixed, 0xFEEF_04BD); // dwSignature
    push_u32(&mut fixed, 0x0001_0000); // dwStrucVersion
    let ms = ((major as u32) << 16) | (minor as u32);
    let ls = ((patch as u32) << 16) | (build as u32);
    push_u32(&mut fixed, ms); // dwFileVersionMS
    push_u32(&mut fixed, ls); // dwFileVersionLS
    push_u32(&mut fixed, ms); // dwProductVersionMS
    push_u32(&mut fixed, ls); // dwProductVersionLS
    push_u32(&mut fixed, 0x3F); // dwFileFlagsMask
    push_u32(&mut fixed, 0); // dwFileFlags
    push_u32(&mut fixed, 0x0004_0004); // VOS_NT_WINDOWS32
    push_u32(&mut fixed, 1); // VFT_APP
    push_u32(&mut fixed, 0); // dwFileSubtype
    push_u32(&mut fixed, 0); // dwFileDateMS
    push_u32(&mut fixed, 0); // dwFileDateLS
    debug_assert_eq!(fixed.len(), 52);

    let mut out = Vec::new();
    let len_pos = out.len();
    push_u16(&mut out, 0); // wLength
    push_u16(&mut out, fixed.len() as u16); // wValueLength = 52
    push_u16(&mut out, 0); // wType = binary
    push_wstr_nul(&mut out, "VS_VERSION_INFO");
    align4(&mut out);
    out.extend_from_slice(&fixed);
    align4(&mut out);

    let entries = [
        ("CompanyName", "Termi Contributors"),
        ("FileDescription", "Termi Out-of-Process PTY Host"),
        ("FileVersion", file_ver_str.as_str()),
        ("InternalName", "termi-pty-host"),
        ("LegalCopyright", "Copyright (c) 2026 Termi Contributors (MIT)"),
        ("OriginalFilename", "termi-pty-host.exe"),
        ("ProductName", "Termi"),
        ("ProductVersion", product_ver),
    ];
    out.extend_from_slice(&build_string_file_info("040904B0", &entries));
    align4(&mut out);
    out.extend_from_slice(&build_var_file_info());

    let total = out.len() as u16;
    out[len_pos..len_pos + 2].copy_from_slice(&total.to_le_bytes());
    out
}

fn write_res_header(buf: &mut Vec<u8>, data_size: u32, header_size: u32, type_id: u16, name_id: u16, lang_id: u16) {
    push_u32(buf, data_size);
    push_u32(buf, header_size);
    // Ordinal type_id: 0xFFFF, id
    push_u16(buf, 0xFFFF);
    push_u16(buf, type_id);
    // Ordinal name_id: 0xFFFF, id
    push_u16(buf, 0xFFFF);
    push_u16(buf, name_id);
    push_u32(buf, 0); // DataVersion
    push_u16(buf, 0x0030); // MemoryFlags (MOVEABLE | PURE)
    push_u16(buf, lang_id);
    push_u32(buf, 0); // Version
    push_u32(buf, 0); // Characteristics
}

fn main() {
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os != "windows" {
        return;
    }

    let pkg_ver = env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.2.0".to_string());
    let parts: Vec<u16> = pkg_ver
        .split(['.', '-', '+'])
        .filter_map(|p| p.parse::<u16>().ok())
        .collect();
    let major = *parts.first().unwrap_or(&0);
    let minor = *parts.get(1).unwrap_or(&2);
    let patch = *parts.get(2).unwrap_or(&0);
    let build = *parts.get(3).unwrap_or(&0);

    let vs_info = build_vs_version_info(major, minor, patch, build, &pkg_ver);

    let mut res = Vec::new();
    // Standard empty 32-byte null resource entry marking 32-bit .res format
    write_res_header(&mut res, 0, 32, 0, 0, 0);
    // RT_VERSION = 16, ID = 1, lang = en-US (0x0409)
    write_res_header(&mut res, vs_info.len() as u32, 32, 16, 1, 0x0409);
    res.extend_from_slice(&vs_info);
    align4(&mut res);

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let res_path = out_dir.join("termi_pty_host_version.res");
    fs::write(&res_path, &res).expect("failed to write version .res");

    println!("cargo:rustc-link-arg={}", res_path.display());
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=Cargo.toml");
}
