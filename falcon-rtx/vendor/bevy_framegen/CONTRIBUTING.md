# Contributing

## Building and testing

You need [mold](https://github.com/rui314/mold) on Linux: `.cargo/config.toml` links with it, several
times faster than the default linker (`pacman -S mold`, `apt-get install mold`); and the Wayland and
xkbcommon headers for the example's window.

The tests run on a real GPU, or on Mesa's software Vulkan driver, with
[cargo-nextest](https://nexte.st). `dlss,auto-install` links NVIDIA's DLSS SDK, which is downloaded
once (≈66 MB, cached in `target/`) **under [NVIDIA's licence](https://github.com/NVIDIA/DLSS/blob/main/LICENSE.txt)**;
leave it out if you do not accept that.

```sh
cargo nextest run --features dlss,auto-install   # unit and integration tests
cargo test --features dlss,auto-install --doc    # doc tests, the README's examples among them
cargo clippy --all-targets --features dlss,auto-install -- -D warnings
cargo fmt --all
```

Without a GPU that has what FSR needs the tests that need one are skipped;
`BEVY_FRAMEGEN_REQUIRE_GPU=1` makes that a failure. `WGPU_BACKEND` and `WGPU_ADAPTER_NAME` choose the
device, `BEVY_FRAMEGEN_DUMP=<directory>` writes the pictures the FSR tests compare.

CI (`.forgejo/workflows/ci.yml`) runs exactly that on software Vulkan, plus clippy with fewer
features and for Windows ([cargo-xwin](https://github.com/rust-cross/cargo-xwin)) and
`cargo package`; the commit title check below is `.forgejo/workflows/commits.yml`. The crate needs
Rust 1.97.1 or newer (Bevy 0.20's minimum).

What CI cannot check:

- **Presentation**, which needs a window:
  `cargo run --release --example showcase -- --exercise --seconds 60` switches everything there is to
  switch and resizes the window. It must neither panic nor log an error.
  `RUST_LOG=bevy_framegen=trace` logs every presented frame.
- **DirectX 12**: on Windows with `WGPU_BACKEND=dx12`, or under Wine with vkd3d-proton's
  `d3d12.dll`/`d3d12core.dll`, DXVK's `dxgi.dll` and Microsoft's `dxcompiler.dll` next to the
  executable; cross-compile with `cargo xwin build --target x86_64-pc-windows-msvc`.
- **DLSS itself**, which needs an NVIDIA RTX GPU. `RUST_LOG=bevy_framegen=debug` includes NGX's own
  log. What is around it runs on any GPU against a stand-in (`src/dlss/stub.rs`): in the unit tests, and
  in the example built with `RUSTFLAGS="--cfg dlss_stub"`.

## Commit messages

Every commit and every pull request title follows
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>(<optional scope>): <summary>

<optional body: what and why>

<optional footer, e.g. BREAKING CHANGE: …>
```

- **Types:** `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci`, `chore`, `revert`.
- **Scope** is optional and names the module: `fix(present): …`, `feat(dlss): …`,
  `chore(deps): …`.
- **Summary** in the imperative, lower case after the colon, no full stop, at most 72 characters
  for the whole line: `fix(present): keep the surface when a window is minimised`.
- A change that breaks the public API gets a `!` after the type or scope (`feat(upscaling)!: …`)
  and a `BREAKING CHANGE:` footer saying what users have to change.

Pull requests are squashed on merge, so the title is the commit that lands on `main`. CI checks
it (`.forgejo/scripts/conventional-commits.sh`, which you can also run locally with a title as
argument) and checks every commit pushed to `main` directly — without the ` (#N)` a squash merge
appends, so a title may use all 72 characters.

## Releases

Releases are automatic ([release-plz](https://release-plz.dev), `release-plz.toml`):

- After every push to `main`, the pull request **"chore: release vX.Y.Z"** is opened or updated.
  It bumps the version from the commits since the last tag — `fix` a patch release, `feat` a
  minor one from 1.0 on, `!` a breaking one, with cargo-semver-checks catching API breaks a
  commit did not announce — and writes `CHANGELOG.md`. Only `feat`, `fix`, `perf`, `refactor`
  and `revert` commits open one; `build`, `ci`, `docs`, `test` and `chore` wait for the next
  release.
- Merging it raises the version on `main`; the next release run sees a version crates.io does not
  have yet and releases it: it tags the commit `vX.Y.Z`, publishes the crate to crates.io, creates
  the Forgejo release with the changelog section as notes, publishes the same version to the
  organisation's cargo registry on Forgejo Packages (registry `forgejo` in `.cargo/config.toml`)
  and attaches the `.crate` file to the release. That last part is
  `.forgejo/scripts/forgejo-packages.sh`; it only adds what is missing, so re-running the release
  workflow (`workflow_dispatch`) repairs a run that failed half-way.

The release workflow does nothing until the repository has its three secrets (listed in
`.forgejo/workflows/release.yml`) and the variable `RELEASE_ENABLED` is `true`.

The first version has no release pull request: it is what `Cargo.toml` says, and the first run after
`RELEASE_ENABLED` is set releases it, with its section of `CHANGELOG.md` as notes. Set the date there
first. That run needs a crates.io token that may create crates (`publish-new`); one with
`publish-update` for this crate can replace it afterwards. Do not publish by hand instead: release-plz
only tags, and makes a Forgejo release of, what it publishes itself.

Never bump the version or edit the released sections of `CHANGELOG.md` by hand; edit the release
pull request instead if its wording needs a touch.

Dependencies, action versions and tool versions are kept current by Renovate
(`renovate.json5`), weekly. Bevy minor updates are excluded: they change this crate's API and are
done by hand, and with them wgpu, naga, ash and windows, which have to be the versions Bevy's wgpu is
built on. sp-fidelity moves together with `src/fsr/backend.rs`, the DLSS SDK (version, checksums) with
`build.rs`, `src/dlss/libraries.rs` and `src/dlss/ffi.rs`.
