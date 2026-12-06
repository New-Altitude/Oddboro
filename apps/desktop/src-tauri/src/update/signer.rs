//! A downloaded update's own code signature, checked before the shell tells
//! the server a new version is ready. The updater already checks the
//! update's minisign signature against the key in `tauri.conf.json`; this is
//! a second lock, from a different key: the operating system's signature of
//! the new build must come from the same signer as the running app's.
//!
//! - Mac: the new `.app` must pass `codesign --verify --deep --strict`
//!   against the running app's designated requirement (its bundle id and
//!   Developer ID team), and Gatekeeper's `spctl --assess`, which checks
//!   Apple's notarization.
//! - Windows: the new installer's Authenticode signature must be valid and
//!   name the running app's publisher.
//! - Linux: an AppImage carries no signature of the system's, so the
//!   minisign check is the only one.
//!
//! The check fails closed only where the running app is itself signed that
//! way. A local or pull request build is not, so it skips the check and says
//! so in the log.

use std::path::Path;
#[cfg(any(target_os = "macos", windows))]
use std::process::{Command, Stdio};

/// What the check found.
#[derive(Debug, PartialEq, Eq)]
pub enum Signer {
    /// The new build comes from the running app's signer. Linux never says so.
    #[cfg_attr(target_os = "linux", allow(dead_code))]
    Same,
    /// The running app carries no signature to compare with.
    Unsigned,
}

/// Whether `bytes`, the update as downloaded, comes from the running app's
/// signer. `app` is the running app: its `.app` bundle on a Mac, its `.exe`
/// on Windows.
#[cfg(target_os = "macos")]
pub fn check(app: &Path, bytes: &[u8]) -> Result<Signer, String> {
    let Some(requirement) = designated(app) else {
        return Ok(Signer::Unsigned);
    };
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let archive = dir.path().join("update.tar.gz");
    std::fs::write(&archive, bytes).map_err(|e| e.to_string())?;
    let unpacked = dir.path().join("new");
    std::fs::create_dir(&unpacked).map_err(|e| e.to_string())?;
    run(Command::new("/usr/bin/tar")
        .arg("-xzf")
        .arg(&archive)
        .arg("-C")
        .arg(&unpacked))
    .map_err(|e| format!("the update would not unpack: {e}"))?;
    let new = std::fs::read_dir(&unpacked)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .find(|p| p.extension().is_some_and(|e| e == "app"))
        .ok_or("the update holds no app")?;
    run(Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict", "-R"])
        .arg(format!("={requirement}"))
        .arg(&new))
    .map_err(|e| format!("the new version is not signed by this app's developer: {e}"))?;
    run(Command::new("/usr/sbin/spctl")
        .args(["--assess", "--type", "execute"])
        .arg(&new))
    .map_err(|e| format!("Gatekeeper refused the new version: {e}"))?;
    Ok(Signer::Same)
}

/// The running app's designated requirement, when it is signed with a
/// Developer ID. An ad hoc signature (a local build) names only its own
/// hash, which no other build can match, so it counts as unsigned.
#[cfg(target_os = "macos")]
fn designated(app: &Path) -> Option<String> {
    let out = Command::new("/usr/bin/codesign")
        .args(["--display", "-r-"])
        .arg(app)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    developer_id(&String::from_utf8_lossy(&out.stdout))
}

/// The requirement in `codesign -d -r-`'s answer, when it is a Developer ID
/// one (anchored at Apple and naming a team).
#[cfg(any(target_os = "macos", test))]
fn developer_id(answer: &str) -> Option<String> {
    let requirement = answer
        .lines()
        .find_map(|l| l.strip_prefix("designated => "))?
        .trim();
    (requirement.contains("anchor apple generic") && requirement.contains("subject.OU"))
        .then(|| requirement.to_string())
}

/// On Windows: the installer's Authenticode signature, valid and from the
/// running app's publisher. PowerShell reads both, with no window.
#[cfg(windows)]
pub fn check(app: &Path, bytes: &[u8]) -> Result<Signer, String> {
    use std::os::windows::process::CommandExt;
    /// Starts the program with no console window.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    /// Exit 2: the running app is not signed. Exit 1: the new one is not
    /// signed by its publisher, and why on stdout.
    const SCRIPT: &str = "$self = Get-AuthenticodeSignature -LiteralPath $env:ODDBORO_SELF; \
        if ($self.Status -ne 'Valid') { exit 2 }; \
        $new = Get-AuthenticodeSignature -LiteralPath $env:ODDBORO_NEW; \
        if ($new.Status -ne 'Valid') { Write-Output \"its signature is $($new.Status)\"; exit 1 }; \
        if ($new.SignerCertificate.Subject -ne $self.SignerCertificate.Subject) { \
        Write-Output \"it is signed by $($new.SignerCertificate.Subject)\"; exit 1 }; exit 0";
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let installer = dir.path().join("update-setup.exe");
    std::fs::write(&installer, bytes).map_err(|e| e.to_string())?;
    let system = std::env::var_os("SystemRoot").map_or_else(
        || std::path::PathBuf::from(r"C:\Windows"),
        std::path::PathBuf::from,
    );
    let out = Command::new(system.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            SCRIPT,
        ])
        .env("ODDBORO_SELF", app)
        .env("ODDBORO_NEW", &installer)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("PowerShell would not start: {e}"))?;
    windows_answer(out.status.code(), &String::from_utf8_lossy(&out.stdout))
}

/// What the Windows script's exit code and words mean.
#[cfg(any(windows, test))]
fn windows_answer(code: Option<i32>, said: &str) -> Result<Signer, String> {
    match code {
        Some(0) => Ok(Signer::Same),
        Some(2) => Ok(Signer::Unsigned),
        _ => Err(format!(
            "the new version is not signed by this app's publisher: {}",
            said.trim()
        )),
    }
}

/// Linux: an AppImage has no signature of the system's to compare.
#[cfg(target_os = "linux")]
pub fn check(_app: &Path, _bytes: &[u8]) -> Result<Signer, String> {
    Ok(Signer::Unsigned)
}

/// Runs a command to its end; its last line of output is the error.
#[cfg(target_os = "macos")]
fn run(command: &mut Command) -> Result<(), String> {
    let out = command
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&out.stderr);
    Err(said
        .lines()
        .last()
        .unwrap_or("it failed")
        .trim()
        .to_string())
}

/// The running app, as `check` takes it: the `.app` bundle on a Mac (three
/// folders above the program), the program itself elsewhere.
pub fn running_app() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    if cfg!(target_os = "macos") {
        let bundle = exe.parent()?.parent()?.parent()?.to_path_buf();
        return bundle
            .extension()
            .is_some_and(|e| e == "app")
            .then_some(bundle);
    }
    Some(exe)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEVELOPER_ID: &str = "designated => identifier \"com.newaltitude.oddboro\" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = \"TEAMID1234\"\n";

    #[test]
    fn only_a_developer_id_requirement_counts_as_signed() {
        assert_eq!(
            developer_id(DEVELOPER_ID).as_deref(),
            Some(DEVELOPER_ID.trim().trim_start_matches("designated => "))
        );
        // An ad hoc signature names only its own hash.
        assert_eq!(developer_id("designated => cdhash H\"0123abcd\"\n"), None);
        // Apple's own apps carry no team.
        assert_eq!(
            developer_id("designated => identifier \"com.apple.Safari\" and anchor apple\n"),
            None
        );
        assert_eq!(developer_id(""), None);
    }

    #[test]
    fn on_windows_only_a_match_passes_and_an_unsigned_app_skips() {
        assert_eq!(windows_answer(Some(0), ""), Ok(Signer::Same));
        assert_eq!(windows_answer(Some(2), ""), Ok(Signer::Unsigned));
        for (code, said) in [
            (Some(1), "it is signed by CN=Someone Else\r\n"),
            (Some(1), "its signature is NotSigned\r\n"),
            (None, ""),
            (Some(3), ""),
        ] {
            let e = windows_answer(code, said).unwrap_err();
            assert!(e.contains("not signed by this app's publisher"), "{e}");
            assert!(e.ends_with(said.trim()), "{e}");
        }
    }

    /// On a Mac with Oddboro installed in /Applications, run by hand:
    /// `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --ignored signer`.
    /// The installed app passes against itself, and any other app fails.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "needs Oddboro and one other Developer ID app in /Applications"]
    fn signer_matches_only_the_same_developer() {
        let tar = |app: &str| {
            let out = Command::new("/usr/bin/tar")
                .args(["-czf", "-", "-C", "/Applications", app])
                .output()
                .unwrap();
            assert!(out.status.success());
            out.stdout
        };
        let oddboro = Path::new("/Applications/Oddboro.app");
        assert_eq!(check(oddboro, &tar("Oddboro.app")), Ok(Signer::Same));
        let other = std::env::var("ODDBORO_OTHER_APP").unwrap_or("Discord.app".into());
        let refused = check(oddboro, &tar(&other)).unwrap_err();
        assert!(
            refused.contains("not signed by this app's developer"),
            "{refused}"
        );
        // A local build, signed ad hoc or not at all, skips the check.
        assert_eq!(
            check(Path::new("/nonexistent/Local.app"), &tar("Oddboro.app")),
            Ok(Signer::Unsigned)
        );
    }
}
