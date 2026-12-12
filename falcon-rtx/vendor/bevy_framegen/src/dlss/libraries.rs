//! Where `cargo run` finds DLSS's libraries.
//!
//! Nothing of the machine a game is built on goes into it: a path there would give away names, and be
//! one that NGX loads libraries from on players' machines, where somebody else may be able to create
//! it.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Where `auto-install` (build.rs) puts the SDK, in the target directory.
const INSTALLED: &str = "dlss-sdk/v310.9.16";

const LIBRARIES: &str = if cfg!(windows) {
    "lib/Windows_x86_64/rel"
} else {
    "lib/Linux_x86_64/rel"
};

/// The directories of libraries for something cargo has started; none otherwise.
pub(super) fn of_cargo() -> Vec<PathBuf> {
    if std::env::var_os("CARGO_MANIFEST_DIR").is_none() {
        return Vec::new();
    }
    let executable = std::env::current_exe().unwrap_or_default();
    find(std::env::var_os("DLSS_SDK"), &executable)
}

/// The SDK the build was told to use, and the one it downloaded.
fn find(sdk: Option<OsString>, executable: &Path) -> Vec<PathBuf> {
    let told = sdk.map(PathBuf::from);
    let installed = executable.ancestors().map(|dir| dir.join(INSTALLED));
    told.into_iter()
        .chain(installed)
        .map(|sdk| sdk.join(LIBRARIES))
        .filter(|libraries| libraries.is_dir())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sdk_is_found_from_the_executable() {
        let root = std::env::temp_dir().join(format!("bevy_framegen-{}", std::process::id()));
        let target = root.join("target");
        let told = root.join("DLSS");
        for sdk in [&target.join(INSTALLED), &told] {
            std::fs::create_dir_all(sdk.join(LIBRARIES)).unwrap();
        }
        let executable = target.join("release/examples/game");
        let installed = target.join(INSTALLED).join(LIBRARIES);
        let both = [told.join(LIBRARIES), installed];
        assert_eq!(find(None, &executable), both[1..]);
        assert_eq!(find(Some(told.into()), &executable), both);
        // Elsewhere there is none.
        assert!(find(None, &root.join("game")).is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nothing_of_the_build_is_compiled_in() {
        assert_eq!(option_env!("BEVY_FRAMEGEN_DLSS_DIR"), None);
    }
}
