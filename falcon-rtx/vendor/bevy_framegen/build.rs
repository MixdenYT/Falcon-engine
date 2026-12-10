//! Finds (or, with `auto-install`, downloads) NVIDIA's DLSS SDK and links its static library.

use std::env;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=DLSS_SDK");
    println!("cargo:rerun-if-env-changed=DOCS_RS");
    println!("cargo:rustc-check-cfg=cfg(dlss)");
    // A stand-in for NGX, see src/dlss/stub.rs.
    println!("cargo:rustc-check-cfg=cfg(dlss_stub)");
    if env::var_os("CARGO_FEATURE_DLSS").is_none() {
        return;
    }
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    let arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    let env = env::var("CARGO_CFG_TARGET_ENV").unwrap();
    let link_dir = match (os.as_str(), arch.as_str(), env.as_str()) {
        ("windows", "x86_64", "msvc") => "lib/Windows_x86_64/x64",
        ("linux", "x86_64", "gnu") => "lib/Linux_x86_64",
        // NVIDIA has no libraries there: DLSS is compiled out.
        _ => return,
    };
    println!("cargo:rustc-cfg=dlss");
    if env::var_os("DOCS_RS").is_some() {
        return;
    }

    let sdk = match env::var_os("DLSS_SDK") {
        // Absolute: rustc does not run where this does.
        Some(sdk) => std::path::absolute(&sdk).unwrap_or_else(|_| PathBuf::from(sdk)),
        #[cfg(feature = "auto-install")]
        None => auto_install::install(&os),
        #[cfg(not(feature = "auto-install"))]
        None => panic!(
            "\n\nThe `dlss` feature links NVIDIA's DLSS SDK. Either set DLSS_SDK to a checkout of \
             https://github.com/NVIDIA/DLSS, or enable the `auto-install` feature, which downloads \
             it under NVIDIA's licence.\n\n"
        ),
    };
    let link_dir = sdk.join(link_dir);
    assert!(
        link_dir.is_dir(),
        "DLSS_SDK: {} does not exist",
        link_dir.display()
    );
    println!("cargo:rustc-link-search=native={}", link_dir.display());
    println!("cargo:rerun-if-changed={}", link_dir.display());
    if os == "windows" {
        let static_crt = env::var("CARGO_CFG_TARGET_FEATURE")
            .is_ok_and(|features| features.split(',').any(|f| f == "crt-static"));
        let library = if static_crt {
            "nvsdk_ngx_s"
        } else {
            "nvsdk_ngx_d"
        };
        println!("cargo:rustc-link-lib=static={library}");
        for library in ["advapi32", "user32", "shell32"] {
            println!("cargo:rustc-link-lib={library}");
        }
    } else {
        println!("cargo:rustc-link-lib=static=nvsdk_ngx");
        println!("cargo:rustc-link-lib=stdc++");
        println!("cargo:rustc-link-lib=dl");
    }
}

#[cfg(feature = "auto-install")]
mod auto_install {
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::{env, fs};

    use sha2::{Digest, Sha256};

    /// The same as in src/dlss/libraries.rs.
    const VERSION: &str = "v310.9.16";

    /// Path in the repository, SHA-256.
    const LINUX: &[(&str, &str)] = &[
        (
            "lib/Linux_x86_64/libnvsdk_ngx.a",
            "d3c50bb0d9624fc35e502a8e929b8fc1e2b505017ebdb84c0d5b627e11a235df",
        ),
        (
            "lib/Linux_x86_64/rel/libnvidia-ngx-dlss.so.310.9.16",
            "30982c937afed85c96b8d313323de9a650a2eec6de1bb0f714b21750f4ce98f6",
        ),
        (
            "lib/Linux_x86_64/rel/libnvidia-ngx-dlssg.so.310.9.16",
            "574839cae01c835de4d5845c36ca9cf75361f8160bd52397142c36a24e29e6f7",
        ),
    ];
    const WINDOWS: &[(&str, &str)] = &[
        (
            "lib/Windows_x86_64/x64/nvsdk_ngx_d.lib",
            "bc43df9ec032004fde681d3e3afd01cde239e03a0125b822e88674c84287f99c",
        ),
        (
            "lib/Windows_x86_64/x64/nvsdk_ngx_s.lib",
            "7b9a5239c1145af5f645ab472aa066f9ea79db36ac819562312aae69d65f3765",
        ),
        (
            "lib/Windows_x86_64/rel/nvngx_dlss.dll",
            "d00b5b0ab29c3ca101b70c3a5ecb3a01b7ef33766a3383a28a18623083e6123e",
        ),
        (
            "lib/Windows_x86_64/rel/nvngx_dlssg.dll",
            "8d59d49b36410dd6b62fef2503a5871d347415bd85d943fa0848563a95dd50c7",
        ),
    ];
    const LICENSE: (&str, &str) = (
        "LICENSE.txt",
        "d4216e39ebef5f9b50a6712ebb37beeb5379862a67733a9999c651f21592aaf0",
    );

    /// Downloads what is needed of the SDK, once.
    pub fn install(os: &str) -> PathBuf {
        let root = cache_dir().join(VERSION);
        let files = if os == "windows" { WINDOWS } else { LINUX };
        for (path, sha256) in files.iter().chain([&LICENSE]) {
            let file = root.join(path);
            if hash(&file).as_deref() == Some(*sha256) {
                continue;
            }
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            let url = format!("https://raw.githubusercontent.com/NVIDIA/DLSS/{VERSION}/{path}");
            // Downloaded next to it and moved into place, so that neither an interrupted build nor
            // two at once leave half a file.
            let part = file.with_extension(format!("part{}", std::process::id()));
            let status = Command::new("curl")
                .args([
                    "--fail",
                    "--silent",
                    "--show-error",
                    "--location",
                    "--retry",
                    "3",
                ])
                .arg("--output")
                .arg(&part)
                .arg(&url)
                .status()
                .expect("auto-install downloads the DLSS SDK with curl, which was not found");
            assert!(status.success(), "downloading {url} failed");
            let got = hash(&part);
            assert!(
                got.as_deref() == Some(*sha256),
                "{url} has SHA-256 {got:?}, expected {sha256}"
            );
            fs::rename(&part, &file).unwrap();
        }
        root
    }

    /// In the target directory, where every build of the workspace shares it and `cargo clean`
    /// removes it.
    fn cache_dir() -> PathBuf {
        let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
        // <target>/<profile>/build/…, whatever the profile is called.
        out.ancestors()
            .find(|dir| dir.file_name().is_some_and(|name| name == "build"))
            .and_then(Path::parent)
            .and_then(Path::parent)
            .map_or_else(|| out.clone(), Path::to_path_buf)
            .join("dlss-sdk")
    }

    fn hash(file: &Path) -> Option<String> {
        let bytes = fs::read(file).ok()?;
        Some(
            Sha256::digest(bytes)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        )
    }
}
