//! Windows file DACLs for the service host. Named principals are well-known SIDs,
//! so granting and validating rights never depends on the machine's UI language.
use std::{
    ffi::{OsStr, c_void},
    fs, io,
    os::windows::{ffi::OsStrExt, fs::MetadataExt},
    path::Path,
    ptr, slice,
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::{
        ACE_HEADER, ACL, ACL_REVISION_DS, AddAce,
        Authorization::{
            ConvertSecurityDescriptorToStringSecurityDescriptorW,
            ConvertStringSecurityDescriptorToSecurityDescriptorW, GetNamedSecurityInfoW,
            SE_FILE_OBJECT, SetNamedSecurityInfoW,
        },
        DACL_SECURITY_INFORMATION, GetAce, GetSecurityDescriptorControl, GetSecurityDescriptorDacl,
        INHERITED_ACE, InitializeAcl, IsValidAcl, PROTECTED_DACL_SECURITY_INFORMATION,
        SE_DACL_PROTECTED, UNPROTECTED_DACL_SECURITY_INFORMATION,
    },
    Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT,
};

const READ_METADATA: &str = "D:(A;;FR;;;BU)";
pub const PRIVATE: &str = "D:P(A;;FA;;;SY)(A;;FA;;;BA)";
pub const ROOT: &str =
    "D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;LS)(A;;0x1200a9;;;BU)";
pub const DATA: &str = "D:(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;LS)";
pub const LOGS: &str = "D:(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;LS)(A;;0x1200a9;;;BU)";
pub const BACKUPS: &str =
    "D:(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;LS)(A;;0x1200a9;;;BU)";
pub const RUNTIME: &str = "D:(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;LS)";
pub const CACHE: &str = "D:(A;OICI;0x1301bf;;;LS)";

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(Some(0)).collect()
}

fn checked_path(path: &Path) -> io::Result<Vec<u16>> {
    if fs::symlink_metadata(path)?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other(
            "Refusing an ACL operation on a reparse point",
        ));
    }
    Ok(wide(path.as_os_str()))
}

// All three security descriptor conversion/lookup functions return LocalAlloc buffers.
struct LocalBuffer(*mut c_void);

impl Drop for LocalBuffer {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

struct Descriptor {
    buffer: LocalBuffer,
}

impl Descriptor {
    fn read(path: &[u16]) -> io::Result<Self> {
        let mut raw = ptr::null_mut();
        let code = unsafe {
            GetNamedSecurityInfoW(
                path.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                &mut raw,
            )
        };
        if code != 0 {
            return Err(io::Error::from_raw_os_error(code as i32));
        }
        Ok(Self {
            buffer: LocalBuffer(raw),
        })
    }

    fn parse(sddl: &str) -> io::Result<Self> {
        let mut raw = ptr::null_mut();
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                wide(OsStr::new(sddl)).as_ptr(),
                1,
                &mut raw,
                ptr::null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(Self {
            buffer: LocalBuffer(raw),
        })
    }

    fn protected(&self) -> io::Result<bool> {
        let mut control = 0;
        let mut revision = 0;
        if unsafe { GetSecurityDescriptorControl(self.buffer.0, &mut control, &mut revision) } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(control & SE_DACL_PROTECTED != 0)
    }

    // The slices borrow this descriptor. Keep object-specific, callback and
    // other nonstandard ACEs intact instead of reconstructing them from text.
    fn entries(&self) -> io::Result<Vec<&[u8]>> {
        let mut dacl = ptr::null_mut();
        let (mut present, mut defaulted) = (0, 0);
        if unsafe {
            GetSecurityDescriptorDacl(self.buffer.0, &mut present, &mut dacl, &mut defaulted)
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        if present == 0 || dacl.is_null() || unsafe { IsValidAcl(dacl) } == 0 {
            return Err(io::Error::other("Missing or invalid DACL"));
        }
        let mut result = Vec::new();
        for i in 0..unsafe { (*dacl).AceCount } {
            let mut raw = ptr::null_mut();
            if unsafe { GetAce(dacl, u32::from(i), &mut raw) } == 0 {
                return Err(io::Error::last_os_error());
            }
            let len = unsafe { (*raw.cast::<ACE_HEADER>()).AceSize } as usize;
            result.push(unsafe { slice::from_raw_parts(raw.cast::<u8>(), len) });
        }
        Ok(result)
    }

    fn explicit(&self) -> io::Result<Vec<&[u8]>> {
        Ok(self
            .entries()?
            .into_iter()
            .filter(|ace| !inherited(ace))
            .collect())
    }
}

// ACCESS_ALLOWED_ACE_TYPE and ACCESS_DENIED_ACE_TYPE, from winnt.h.
const ALLOW: u8 = 0;
const DENY: u8 = 1;

fn inherited(ace: &[u8]) -> bool {
    ace[1] & INHERITED_ACE as u8 != 0
}

pub fn sddl(path: &Path) -> io::Result<Vec<u16>> {
    let descriptor = Descriptor::read(&checked_path(path)?)?;
    let mut raw = ptr::null_mut();
    if unsafe {
        ConvertSecurityDescriptorToStringSecurityDescriptorW(
            descriptor.buffer.0,
            1,
            DACL_SECURITY_INFORMATION,
            &mut raw,
            ptr::null_mut(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let _allocation = LocalBuffer(raw.cast());
    // Win32 returns a null-terminated UTF-16 string. The terminator is not
    // part of the SDDL record stored in a permissions snapshot.
    let mut len = 0;
    while unsafe { *raw.add(len) } != 0 {
        len += 1;
    }
    Ok(unsafe { slice::from_raw_parts(raw, len) }.to_vec())
}

pub fn verify(path: &Path) -> io::Result<()> {
    let descriptor = Descriptor::read(&checked_path(path)?)?;
    let mut inherited_seen = false;
    let mut allow_seen = false;
    for ace in descriptor.entries()? {
        if inherited(ace) {
            inherited_seen = true;
        } else if inherited_seen || (ace[0] == DENY && allow_seen) {
            return Err(io::Error::other("Noncanonical DACL"));
        } else if ace[0] == ALLOW {
            allow_seen = true;
        }
    }
    Ok(())
}

fn write(path: &[u16], explicit: &[&[u8]], protected: bool) -> io::Result<()> {
    let bytes = size_of::<ACL>() + explicit.iter().map(|entry| entry.len()).sum::<usize>();
    if bytes > u16::MAX as usize {
        return Err(io::Error::other("DACL exceeds Windows size limit"));
    }
    // Win32 requires DWORD-aligned ACL storage. An empty ACL used to restore
    // normal inheritance must be non-null (a null DACL grants everyone access).
    let mut storage = vec![0u32; bytes.div_ceil(4)];
    let acl = storage.as_mut_ptr().cast::<ACL>();
    if unsafe { InitializeAcl(acl, bytes as u32, ACL_REVISION_DS) } == 0 {
        return Err(io::Error::last_os_error());
    }
    for entry in explicit {
        if unsafe {
            AddAce(
                acl,
                ACL_REVISION_DS,
                u32::MAX,
                entry.as_ptr().cast(),
                entry.len() as u32,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    let inheritance = if protected {
        PROTECTED_DACL_SECURITY_INFORMATION
    } else {
        UNPROTECTED_DACL_SECURITY_INFORMATION
    };
    let code = unsafe {
        SetNamedSecurityInfoW(
            path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | inheritance,
            ptr::null_mut(),
            ptr::null_mut(),
            acl,
            ptr::null(),
        )
    };
    if code != 0 {
        return Err(io::Error::from_raw_os_error(code as i32));
    }
    let actual = Descriptor::read(path)?;
    if actual.protected()? != protected || actual.explicit()? != explicit {
        return Err(io::Error::other(
            "Windows did not apply the requested file permissions",
        ));
    }
    Ok(())
}

pub fn replace(path: &Path, sddl: &str) -> io::Result<()> {
    let desired = Descriptor::parse(sddl)?;
    write(
        &checked_path(path)?,
        &desired.explicit()?,
        desired.protected()?,
    )
}

pub fn reset(path: &Path) -> io::Result<()> {
    write(&checked_path(path)?, &[], false)
}

// Replace only ordinary allow entries for the principals being granted access.
// Explicit denies and site-specific permissions survive outside managed data.
fn grant(path: &Path, sddl: &str, keep_protection: bool) -> io::Result<()> {
    let path = checked_path(path)?;
    let desired = Descriptor::parse(sddl)?;
    let current = Descriptor::read(&path)?;
    let grants = desired.explicit()?;
    let mut entries = current.explicit()?;
    // ACCESS_ALLOWED_ACE has a 4-byte header, a 4-byte mask and a trailing SID.
    entries.retain(|ace| ace[0] != ALLOW || !grants.iter().any(|grant| grant[8..] == ace[8..]));
    entries.extend(grants);
    let protected = if keep_protection {
        current.protected()?
    } else {
        desired.protected()?
    };
    write(&path, &entries, protected)
}

pub fn grant_directory(path: &Path, sddl: &str) -> io::Result<()> {
    grant(path, sddl, false)
}

pub fn grant_metadata_read(path: &Path) -> io::Result<()> {
    grant(path, READ_METADATA, true)
}

pub fn enable_inheritance(path: &Path) -> io::Result<()> {
    let path = checked_path(path)?;
    let current = Descriptor::read(&path)?;
    if current.protected()? {
        write(&path, &current.explicit()?, false)?;
    }
    Ok(())
}
